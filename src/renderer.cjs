"use strict";

const { threadKey, validId } = require("./tree.cjs");
const { ROOT, ROW, TITLE, ATTRIBUTES, CSS, collectRows, render, clear } = require("./sidebar.cjs");

const MAX_IN_FLIGHT = 3;
const MAX_CACHED = 1024;
const MAX_COLLAPSED = 512;
const RETRY_DELAYS = [1200, 5000];
const STORAGE_KEY = "collapsed";
const STRUCTURE = ROW + ", " + TITLE + ", [data-kft-prefix], [data-kft-toggle]";

function startRenderer(api, doc) {
    const win = doc.defaultView;
    const style = doc.createElement("style");
    style.dataset.tweak = api.manifest.id;
    style.textContent = CSS;
    doc.head.append(style);

    let stored;
    try { stored = api.storage.get(STORAGE_KEY, []); } catch { /* 隐私模式下仅保存在内存。 */ }
    const collapsed = new Set(Array.isArray(stored)
        ? stored.filter(key => typeof key === "string").slice(-MAX_COLLAPSED) : []);
    const parents = new Map();
    const failed = new Map();
    const pending = new Set();
    let root, rows = [], waiting = [], wanted = new Set(), previous, active;
    let stopped = false, frame = 0, retry = 0, rescan = true, reveal = true;
    let reported = false;

    function save() {
        try { api.storage.set(STORAGE_KEY, [...collapsed].slice(-MAX_COLLAPSED)); }
        catch { /* 仍可在本次会话中折叠。 */ }
    }

    function toggle(key) {
        if (stopped) return;
        if (!collapsed.delete(key)) collapsed.add(key);
        reveal = false;
        save();
        schedule(false);
    }

    function schedule(scan = true) {
        rescan ||= scan;
        if (stopped || frame || doc.hidden) return;
        frame = win.requestAnimationFrame(refresh);
    }

    const observer = new win.MutationObserver(records => {
        for (const record of records) {
            if (!root) {
                for (const node of record.addedNodes) {
                    if (node.nodeType === 1 && (node.matches(ROOT) || node.querySelector(ROOT))) return schedule();
                }
                continue;
            }
            if (!root.isConnected || record.type === "attributes") return schedule();
            if (!root.contains(record.target)) continue;
            if (previous?.containers.has(record.target)) return schedule();
            for (const nodes of [record.addedNodes, record.removedNodes]) {
                for (const node of nodes) {
                    if (node.nodeType === 1 && (node.matches(STRUCTURE) || node.querySelector(STRUCTURE))) {
                        return schedule();
                    }
                }
            }
        }
    });

    function observe() {
        if (!root) {
            observer.observe(doc.documentElement, { childList: true, subtree: true });
            return;
        }
        observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ATTRIBUTES });
        // 会话正文流式更新时不扫描整个文档，只监听侧栏以及其挂载点。
        for (let parent = root.parentElement; parent; parent = parent.parentElement) {
            observer.observe(parent, { childList: true });
        }
    }

    function refresh() {
        frame = 0;
        if (stopped || doc.hidden) return;
        observer.disconnect();
        try {
            if (rescan) {
                rescan = false;
                root = doc.querySelector(ROOT);
                rows = root ? collectRows(root) : [];
                const current = rows.find(row => row.active)?.key;
                if (current !== active) {
                    active = current;
                    reveal = true;
                }
                const unique = new Map(rows.map(row => [row.key, row]));
                wanted = new Set(unique.keys());
                waiting = [...unique.values()].filter(row => !parents.has(row.key) && !pending.has(row.key));
                for (const key of failed.keys()) if (!wanted.has(key)) failed.delete(key);
                for (const key of parents.keys()) {
                    if (parents.size <= MAX_CACHED) break;
                    if (!wanted.has(key)) parents.delete(key);
                }
            }
            const size = collapsed.size;
            const next = render(rows, parents, collapsed, toggle, reveal);
            clear(previous, next);
            previous = next;
            if (size !== collapsed.size) save();
            pump();
        } finally {
            observe();
        }
    }

    async function lookup({ key, hostId, threadId }) {
        pending.add(key);
        try {
            const reply = await api.ipc.invoke("parent", { hostId, threadId });
            if (stopped) return;
            if (reply?.parentId === null || validId(reply?.parentId)) {
                parents.set(key, reply.parentId ? threadKey(hostId, reply.parentId) : null);
                failed.delete(key);
                if (reply.parentId && wanted.has(key)) schedule(false);
                return;
            }
        } catch { /* 连接尚未就绪时最多重试两次。 */ }
        finally {
            pending.delete(key);
        }
        if (stopped || !wanted.has(key)) return;
        const attempts = (failed.get(key)?.attempts ?? 0) + 1;
        const delay = RETRY_DELAYS[attempts - 1];
        failed.set(key, { attempts, due: delay ? Date.now() + delay : Infinity });
    }

    function pump() {
        if (stopped || doc.hidden) return;
        while (waiting.length && pending.size < MAX_IN_FLIGHT) {
            const row = waiting.shift();
            if (failed.get(row.key)?.due > Date.now() || parents.has(row.key) || pending.has(row.key)) continue;
            void lookup(row).finally(pump);
        }
        if (!waiting.length) armRetry();
    }

    function armRetry() {
        if (stopped || doc.hidden) return;
        win.clearTimeout(retry);
        retry = 0;
        let due = Infinity;
        for (const [key, failure] of failed) {
            if (!pending.has(key)) due = Math.min(due, failure.due);
        }
        if (Number.isFinite(due)) {
            retry = win.setTimeout(() => {
                retry = 0;
                schedule();
            }, Math.max(0, due - Date.now()));
        } else if (!pending.size && !reported && root && rows.length && !frame) {
            reported = true;
            api.log?.debug?.("Sidebar ready", {
                mounted: root.querySelectorAll(ROW).length, eligible: rows.length, resolved: parents.size,
                unavailable: failed.size, forks: rows.filter(row => parents.get(row.key)).length,
                controls: root.querySelectorAll("[data-kft-toggle]").length,
                nested: root.querySelectorAll("[data-kft-prefix]").length,
            });
        }
    }

    function resume() {
        if (doc.hidden) return;
        failed.clear();
        schedule();
    }

    doc.addEventListener("visibilitychange", resume);
    win.addEventListener("online", resume);
    api.log?.debug?.("Renderer ready", {
        visible: !doc.hidden, sidebar: !!doc.querySelector(ROOT),
        visualTabOrder: win.CSS?.supports?.("reading-flow", "flex-visual") ?? false,
    });
    schedule();
    return () => {
        stopped = true;
        win.cancelAnimationFrame(frame);
        win.clearTimeout(retry);
        observer.disconnect();
        doc.removeEventListener("visibilitychange", resume);
        win.removeEventListener("online", resume);
        clear(previous);
        style.remove();
    };
}

module.exports = { startRenderer };
