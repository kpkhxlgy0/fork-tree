"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");
const { startRenderer } = require("../src/renderer.cjs");

const id = n => "00000000-0000-7000-8000-" + String(n).padStart(12, "0");
const selector = "[data-kft-prefix]";
const toggle = el => el.querySelector("[data-kft-toggle]");
const hidden = el => el.hasAttribute("data-kft-hidden");
const make = (doc, name, attrs = {}) => {
    const el = doc.createElement(name);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
};

function setup(t, links = { 2: 1, 3: 2 }, resolver) {
    const dom = new JSDOM("<!doctype html><body><div id=app-shell-sidebar></div><main></main>", {
        pretendToBeVisual: true,
    });
    const win = dom.window;
    const doc = win.document;
    const root = doc.querySelector("#app-shell-sidebar");
    const frames = new Map();
    let next = 0;
    win.requestAnimationFrame = cb => { frames.set(++next, cb); return next; };
    win.cancelAnimationFrame = index => frames.delete(index);
    const storage = new Map();
    const calls = [];
    const api = {
        manifest: require("../manifest.json"),
        storage,
        ipc: { async invoke(method, args) {
            calls.push(args);
            assert.equal(method, "parent");
            if (resolver) return resolver(args);
            const parent = links[Number(args.threadId.slice(-4))];
            return { parentId: parent ? id(parent) : null };
        } },
    };
    function group(name) {
        const list = make(doc, "div", { "data-sidebar-archive-list": name, role: "list" });
        list.style.display = "flex";
        list.style.flexDirection = "column";
        root.append(list);
        return list;
    }
    const main = group("project");
    function row(num, parent = main, host = "local") {
        const item = make(doc, "div", { role: "listitem" });
        const wrap = make(doc, "div", { "data-sidebar-archive-key": "local:" + id(num) });
        const native = make(doc, "div", {
            "data-app-action-sidebar-thread-row": "",
            "data-app-action-sidebar-thread-kind": "local",
            "data-app-action-sidebar-thread-id": "local:" + id(num),
            "data-app-action-sidebar-thread-host-id": host,
            "data-app-action-sidebar-thread-pinned": "false",
            "data-sidebar-archive-thread-id": id(num),
            role: "button",
        });
        const trigger = make(doc, "div", { "data-thread-title-trigger": "" });
        const title = make(doc, "span", { "data-thread-title": "" });
        title.textContent = "Original title " + num;
        trigger.append(title);
        native.append(trigger);
        wrap.append(native);
        item.append(wrap);
        parent.append(item);
        return Object.assign(item, { native, label: title });
    }
    async function flush() {
        for (let i = 0; i < 12; i++) {
            await new Promise(resolve => setImmediate(resolve));
            if (!frames.size) return;
            const work = [...frames.values()];
            frames.clear();
            for (const perform of work) perform();
        }
        assert.fail("render loop");
    }
    let stop = startRenderer(api, doc);
    t.after(() => { stop(); win.close(); });
    return { doc, win, main, root, row, group, calls, storage, flush, stop: () => stop(),
        reload() { stop(); stop = startRenderer(api, doc); } };
}

test("visual order, two-level folding, independent nested state and cleanup without native reparenting", async t => {
    const env = setup(t);
    const { main, row, flush } = env;
    const grandchild = row(3), other = row(4), child = row(2), parent = row(1);
    const more = make(env.doc, "button");
    main.append(more);
    const original = [...main.children];
    let nativeClicks = 0;
    main.addEventListener("click", () => nativeClicks++);
    await flush();
    const shown = [...main.children].sort((a, b) =>
        Number(a.style.getPropertyValue("--kft-position")) - Number(b.style.getPropertyValue("--kft-position")));
    assert.deepEqual(shown, [other, parent, child, grandchild, more]);
    assert.deepEqual([...main.children], original);
    assert.equal(main.querySelectorAll(selector).length, 2);
    assert.equal(main.querySelectorAll(selector + " svg").length, 0);
    assert.ok(main.hasAttribute("data-kft-stack"));
    assert.match(env.doc.head.querySelector("style").textContent, /reading-flow: flex-visual/);
    assert.equal(toggle(parent).getAttribute("aria-expanded"), "true");
    toggle(child).click();
    await flush();
    assert.equal(hidden(grandchild), true);
    toggle(parent).click();
    await flush();
    assert.equal(hidden(child), true);
    assert.equal(hidden(other), false);
    assert.equal(toggle(parent).getAttribute("aria-expanded"), "false");
    assert.equal(nativeClicks, 0);
    parent.label.click();
    assert.equal(nativeClicks, 1);
    env.reload();
    await flush();
    assert.ok(hidden(child));
    toggle(parent).click();
    await flush();
    assert.equal(hidden(child), false);
    assert.ok(hidden(grandchild));
    child.label.textContent = "Renamed";
    await flush();
    assert.equal(child.label.textContent, "Renamed");
    assert.ok(toggle(child));
    env.stop();
    assert.equal(main.querySelector("[data-kft-hidden],[data-kft-prefix],[data-kft-toggle],[data-kft-ordered]"), null);
    assert.equal(env.doc.head.querySelector("style"), null);
    assert.deepEqual([...main.children], original);
});

test("only nested rows keep tree lines and no fork glyph, including when the parent is pinned", async t => {
    const { row, group, flush } = setup(t);
    const parent = row(1), child = row(2), leaf = row(3);
    const indent = item => item.querySelector(selector)?.style.getPropertyValue("--kft-indent");
    await flush();

    assert.deepEqual([parent, child, leaf].map(indent), [undefined, "15px", "30px"]);
    assert.equal(child.querySelector(selector).childElementCount, 0);
    assert.equal(leaf.querySelector("svg"), null);
    assert.equal(toggle(leaf), null);
    assert.equal(toggle(child), child.label.nextElementSibling);

    parent.native.dataset.appActionSidebarThreadPinned = "true";
    group("pinned").append(parent);
    await flush();
    assert.deepEqual([child, leaf].map(indent), [undefined, "15px"]);
    assert.equal(toggle(parent), null);
    toggle(child).click();
    await flush();
    assert.ok(hidden(leaf));
    assert.equal(child.label.textContent, "Original title 2");
});

test("trailing chevron appears on hover only for parents and leaves native actions intact", async t => {
    const { row, win, doc, flush, stop } = setup(t);
    const parent = row(1), child = row(2);
    const rail = make(doc, "div", { "data-sidebar-preview-action": "" });
    const pin = make(doc, "button"), archive = make(doc, "button");
    rail.append(pin, archive);
    parent.native.append(rail);
    const before = parent.native.outerHTML;
    await flush();

    const button = toggle(parent);
    assert.equal(parent.label.nextElementSibling, button);
    assert.equal(button.closest("[data-thread-title-trigger]"), parent.label.parentElement);
    assert.equal(win.getComputedStyle(button).display, "none");
    assert.equal(toggle(child), null);
    assert.deepEqual([...rail.children], [pin, archive]);

    // jsdom 无鼠标位置，用测试属性匹配同一套悬停样式。
    const style = doc.head.querySelector("style");
    style.textContent = style.textContent.replaceAll(":hover", "[data-test-hover]");
    parent.native.setAttribute("data-test-hover", "");
    assert.equal(win.getComputedStyle(button).display, "inline-flex");
    assert.equal(win.getComputedStyle(button).width, "20px");
    button.click();
    await flush();
    assert.equal(button.getAttribute("aria-expanded"), "false");
    assert.ok(hidden(child));
    parent.native.removeAttribute("data-test-hover");
    assert.equal(win.getComputedStyle(button).display, "none");
    stop();
    assert.equal(parent.native.outerHTML, before);
});

test("pin parent only, pin both, unpin parent, unpin child, move in and out of custom groups", async t => {
    const { row, flush, main, group, calls } = setup(t);
    const parent = row(1), fork = row(2);
    const pinned = group("pins"), custom = group("custom");
    await flush();
    toggle(parent).click();
    await flush();
    assert.ok(hidden(fork));
    function move(item, list, pin) {
        item.native.dataset.appActionSidebarThreadPinned = String(pin);
        list.append(item);
    }
    async function separated() {
        await flush();
        assert.equal(toggle(parent), null);
        assert.equal(hidden(fork), false);
        assert.equal(fork.querySelector(selector), null);
        assert.equal(fork.querySelector("svg"), null);
    }
    move(parent, pinned, true);
    await separated();
    move(fork, pinned, true);
    await flush();
    assert.ok(toggle(parent));
    assert.ok(hidden(fork));
    move(parent, main, false);
    await separated();
    move(fork, main, false);
    await flush();
    assert.ok(toggle(parent));
    move(fork, custom, false);
    await separated();
    move(parent, custom, false);
    await flush();
    assert.ok(toggle(parent));
    move(fork, main, false);
    await separated();
    assert.equal(calls.length, 2);
});

test("attribute-only reclassification, same name and host isolation never leak collapse between scopes", async t => {
    const { row, flush, calls } = setup(t);
    const parent = row(1), child = row(2), remote = row(2, undefined, "remote-control:elsewhere");
    const plain = row(4);
    plain.label.textContent = parent.label.textContent + " (2)";
    await flush();
    toggle(parent).click();
    await flush();
    assert.equal(hidden(remote), false);
    assert.equal(plain.querySelector(selector), null);
    child.native.dataset.appActionSidebarThreadPinned = "true";
    await flush();
    assert.equal(hidden(child), false);
    child.native.dataset.appActionSidebarThreadPinned = "false";
    await flush();
    assert.ok(hidden(child));
    child.setAttribute("data-app-action-sidebar-section", "");
    await flush();
    assert.equal(hidden(child), false);
    assert.equal(calls.length, 4);
});

test("active navigation expands ancestors, explicit collapse remains possible, replaced rows get fresh decorations", async t => {
    const { row, flush, calls, doc } = setup(t);
    const parent = row(1), child = row(2), leaf = row(3);
    await flush();
    toggle(parent).click();
    await flush();
    leaf.native.setAttribute("aria-current", "page");
    await flush();
    assert.equal(hidden(leaf), false);
    toggle(parent).click();
    await flush();
    assert.ok(hidden(leaf));
    const title = child.label.cloneNode(true);
    child.label.replaceWith(title);
    doc.querySelector("main").append("streaming");
    await flush();
    assert.equal(child.querySelectorAll(selector).length, 1);
    assert.equal(calls.length, 3);
    assert.ok(hidden(leaf));
    child.remove();
    await flush();
    assert.equal(toggle(parent), null);
    assert.equal(hidden(leaf), false);
    assert.equal(hidden(child), false);
    assert.equal(child.querySelector(selector), null);
});

test("renamed or reused native row is bound by its current ID, stale replies and stop cannot patch it", async t => {
    const resolvers = new Map();
    const { row, flush, stop, main } = setup(t, {}, args =>
        new Promise(resolve => resolvers.set(args.threadId, resolve)));
    row(1);
    const item = row(2);
    await flush();
    item.native.dataset.sidebarArchiveThreadId = id(5);
    await flush();
    resolvers.get(id(2))({ parentId: id(1) });
    await flush();
    assert.equal(main.querySelector(selector), null);
    stop();
    resolvers.get(id(5))({ parentId: id(1) });
    resolvers.get(id(1))({ parentId: null });
    await flush();
    assert.equal(main.querySelector(selector), null);
});

test("only mounted rows are queried, duplicates share lookups and concurrency is bounded", async t => {
    let inFlight = 0, max = 0;
    const { row, group, calls, flush } = setup(t, {}, async () => {
        max = Math.max(max, ++inFlight);
        await new Promise(resolve => setImmediate(resolve));
        inFlight--;
        return { parentId: null };
    });
    for (let i = 1; i < 13; i++) row(i);
    row(2, group("duplicate"));
    const excluded = row(44);
    excluded.native.dataset.appActionSidebarThreadKind = "cloud";
    await flush();
    for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls.length, 12);
    assert.ok(max <= 3);
});

test("sections inside an outer list keep independent roots after native regrouping", async t => {
    const { row, flush, main, doc, calls } = setup(t);
    const section = make(doc, "section", { "data-app-action-sidebar-section": "" });
    section.style.display = "flex";
    section.style.flexDirection = "column";
    const outside = section.cloneNode();
    main.append(section, outside);
    const child = row(2, section);
    const parent = row(1, section);
    const separate = row(2, outside);
    await flush();
    assert.ok(toggle(parent));
    assert.equal(parent.style.getPropertyValue("--kft-position"), "0");
    assert.equal(child.style.getPropertyValue("--kft-position"), "1");
    toggle(parent).click();
    await flush();
    assert.ok(hidden(child));
    assert.ok(!hidden(separate));
    assert.ok(!hidden(section));
    outside.append(parent);
    await flush();
    assert.equal(hidden(child), false);
    assert.equal(hidden(separate), true);
    assert.equal(calls.length, 2);
});

test("failed lookups with different due times recover while the sidebar is idle", async t => {
    let now = 1000, seq = 0;
    t.mock.method(Date, "now", () => now);
    const timers = new Map(), attempts = new Map();
    let finishSecond;
    const { win, row, flush } = setup(t, {}, async ({ threadId }) => {
        const count = (attempts.get(threadId) ?? 0) + 1;
        attempts.set(threadId, count);
        if (threadId === id(1)) return { parentId: null };
        if (count === 1) {
            if (threadId === id(3)) return new Promise(resolve => { finishSecond = resolve; });
            return null;
        }
        return { parentId: id(1) };
    });
    win.setTimeout = (fn, ms) => { timers.set(++seq, { fn, due: now + ms }); return seq; };
    win.clearTimeout = key => timers.delete(key);
    const parent = row(1);
    row(2);
    row(3);
    await flush();
    now += 500;
    finishSecond(null);
    await flush();
    for (let count = 0; count < 2; count++) {
        assert.equal(timers.size, 1);
        const [key, timer] = [...timers][0];
        timers.delete(key);
        now = timer.due;
        timer.fn();
        await flush();
    }
    assert.equal(timers.size, 0);
    assert.equal(attempts.get(id(2)), 2);
    assert.equal(attempts.get(id(3)), 2);
    assert.match(toggle(parent).title, /\(2\)/);
});

test("sidebar remount and parent pagination restore rows without losing their titles", async t => {
    const { row, flush, doc, root, main, calls } = setup(t);
    const child = row(2);
    const before = main.outerHTML;
    await flush();
    assert.equal(child.querySelector(selector), null);
    const parent = row(1);
    await flush();
    assert.ok(toggle(parent));
    root.remove();
    await flush();
    parent.remove();
    assert.equal(main.outerHTML, before);
    doc.body.append(root);
    await flush();
    assert.equal(child.querySelector(selector), null);
    assert.equal(calls.length, 2);
});

test("native item styles and pagination controls are restored on stop", async t => {
    const { row, flush, main, doc, stop } = setup(t);
    const child = row(2);
    child.style.transform = "translateY(0px)";
    const parent = row(1);
    const before = main.outerHTML;
    await flush();
    const more = make(doc, "button");
    main.append(more);
    await flush();
    assert.equal(more.style.getPropertyValue("--kft-position"), "2");
    toggle(parent).click();
    await flush();
    assert.equal(doc.defaultView.getComputedStyle(child).display, "none");
    stop();
    more.remove();
    assert.equal(main.outerHTML, before);
});
