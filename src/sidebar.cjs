"use strict";

const { buildTree, validId, validHost, threadKey } = require("./tree.cjs");

const ROOT = "[data-sidebar-navigation-root], #app-shell-sidebar";
const ROW = "[data-app-action-sidebar-thread-row]";
const LIST = "[data-sidebar-archive-list], [data-sidebar-nav-list], [role=list]";
const GROUP = "[data-app-action-sidebar-section], [data-sidebar-project-container-id], [data-app-action-sidebar-project-list-id]";
const TITLE = "[data-thread-title]";
const PREFIX = "[data-kft-prefix]";
const ATTRIBUTES = [
    "data-app-action-sidebar-thread-row", "data-thread-title", "data-sidebar-archive-key",
    "data-sidebar-nav-list", "data-app-action-sidebar-section", "data-sidebar-thread-drag-overlay", "role",
    "data-sidebar-archive-thread-id", "data-app-action-sidebar-thread-id",
    "data-app-action-sidebar-thread-kind", "data-app-action-sidebar-thread-host-id",
    "data-app-action-sidebar-thread-pinned", "data-app-action-sidebar-thread-active",
    "data-sidebar-archive-list", "data-sidebar-project-container-id", "data-app-action-sidebar-project-list-id",
    "data-app-action-sidebar-section-heading", "aria-current",
];

const CSS = `
[data-kft-hidden] { display: none !important; }
:where([data-kft-stack]) { display: flex; flex-direction: column; reading-flow: flex-visual; }
[data-kft-ordered] { order: var(--kft-position) !important; }
[data-kft-ordered].contents > * { order: var(--kft-position) !important; }
/* 抵消原生 gap-2，只有子会话的树线占用左侧空间。 */
[data-kft-prefix] {
    position: relative; flex: none; inline-size: var(--kft-indent); block-size: 0;
    margin-inline-end: calc(-2 * var(--spacing, 4px)); pointer-events: none;
}
[data-kft-prefix]::before {
    content: ""; position: absolute; inset-inline-end: 3px; bottom: 0;
    height: 12px; width: 7px; border-inline-start: 1px solid;
    border-bottom: 1px solid; border-end-start-radius: 4px; opacity: .38;
}
/* 放在标题区域末尾，利用原生操作栏左侧的留白与 Pin 保持 6px 间隔。 */
[data-kft-toggle] {
    display: none; position: relative; z-index: 1; flex: none;
    margin-inline-start: auto; margin-inline-end: -7px;
    align-items: center; justify-content: center; width: 20px; height: 20px;
    padding: 0; border: 0; border-radius: 4px; cursor: pointer;
    background: transparent; color: var(--color-text-secondary-ghost, inherit);
}
[data-app-action-sidebar-thread-row]:is(:hover, :focus-visible, :has(:focus-visible)) [data-kft-toggle] {
    display: inline-flex;
}
[data-kft-toggle]:is(:hover, :focus-visible) {
    background: color-mix(in srgb, currentColor 12%, transparent);
    color: var(--color-text-secondary-ghost-hover, inherit);
}
[data-kft-toggle]:focus-visible { outline: 1px solid currentColor; outline-offset: -1px; }
[data-kft-toggle][aria-expanded=true] svg { transform: rotate(90deg); }
`;

function collectRows(root) {
    const rows = [];
    for (const element of root.querySelectorAll(ROW)) {
        if (element.closest("[data-sidebar-thread-drag-overlay]")) continue;
        const data = element.dataset;
        if (data.appActionSidebarThreadKind !== "local") continue;
        const threadId = data.sidebarArchiveThreadId ?? data.appActionSidebarThreadId?.replace(/^local:/, "");
        const hostId = data.appActionSidebarThreadHostId || "local";
        const title = element.querySelector(TITLE);
        if (!validId(threadId) || !validHost(hostId) || !title) continue;

        const section = element.closest(GROUP);
        const list = element.parentElement?.closest(LIST + ", " + GROUP);
        let item = element;
        if (list) {
            while (item.parentElement !== list) item = item.parentElement;
        } else {
            item = element.closest("[data-sidebar-archive-key]") ?? element;
        }
        const container = item.parentElement;
        rows.push({
            key: threadKey(hostId, threadId), hostId, threadId, element, title, item, container, section,
            pinned: data.appActionSidebarThreadPinned === "true",
            active: data.appActionSidebarThreadActive === "true" || element.getAttribute("aria-current") === "page",
        });
    }
    return rows;
}

function chevron(doc) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = doc.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.6");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    const path = doc.createElementNS(ns, "path");
    path.setAttribute("d", "m6 4 4 4-4 4");
    svg.append(path);
    return svg;
}

function addToggle(target, key, toggle) {
    const doc = target.ownerDocument;
    const button = doc.createElement("button");
    button.type = "button";
    button.dataset.kftToggle = "";
    button.dataset.kftKey = key;
    button.dataset.sidebarPreviewAction = "";
    button.append(chevron(doc));
    for (const type of ["pointerdown", "mousedown", "dblclick", "pointerup", "mouseup"]) {
        button.addEventListener(type, event => event.stopPropagation());
    }
    for (const type of ["keydown", "keyup"]) {
        button.addEventListener(type, event => {
            if (event.key === "Enter" || event.key === " ") event.stopPropagation();
        });
    }
    button.addEventListener("click", event => {
        event.stopPropagation();
        event.preventDefault();
        toggle(key);
    });
    target.append(button);
    return button;
}

function decorate(node, collapsed, toggle, decorations) {
    const { row, depth, children } = node;
    const { title } = row;
    if (depth) {
        let prefix = title.previousElementSibling;
        if (!prefix?.matches(PREFIX)) {
            prefix = title.ownerDocument.createElement("span");
            prefix.dataset.kftPrefix = "";
            prefix.setAttribute("aria-hidden", "true");
            title.before(prefix);
        }
        prefix.style.setProperty("--kft-indent", Math.min(depth, 5) * 15 + "px");
        decorations.add(prefix);
    }
    if (!children.length) return;
    const target = title.closest("[data-thread-title-trigger]") ?? title.parentElement;
    let button = target.querySelector(":scope > [data-kft-toggle]");
    if (button?.dataset.kftKey !== row.key) {
        button?.remove();
        button = addToggle(target, row.key, toggle);
    }
    const expanded = !collapsed.has(row.key);
    button.setAttribute("aria-expanded", String(expanded));
    button.title = (expanded ? "折叠" : "展开") + "分叉会话 (" + children.length + ")";
    button.setAttribute("aria-label", button.title);
    decorations.add(button);
}

// 用原生列表的行容器排序，不挪动 React 或 Owl 管理的节点，也不写入原生分组。
function render(rows, parents, collapsed, toggle, reveal) {
    const lists = new Map();
    const used = { decorations: new Set(), hidden: new Set(), ordered: new Set(), containers: new Set() };
    const itemCounts = new Map();
    for (const row of rows) {
        itemCounts.set(row.item, (itemCounts.get(row.item) ?? 0) + 1);
        if (!lists.has(row.container)) lists.set(row.container, []);
        lists.get(row.container).push(row);
        row.parentKey = parents.get(row.key);
    }
    for (const [container, list] of lists) {
        // 同一个容器也可能混排置顶项、普通会话及多个项目。只替换各自占用的槽位。
        const sections = new Map();
        for (const row of list) {
            const scope = itemCounts.get(row.item) > 1 ? row : row.section;
            if (!sections.has(scope)) sections.set(scope, [[], []]);
            sections.get(scope)[Number(row.pinned)].push(row);
        }

        const slots = new Map();
        for (const groups of sections.values()) {
            for (const group of groups) {
                if (!group.length) continue;
                const nodes = buildTree(group);
                if (reveal) {
                    for (const node of nodes) {
                        if (!node.row.active) continue;
                        for (let p = node.parent; p; p = p.parent) collapsed.delete(p.row.key);
                    }
                }
                nodes.forEach((node, i) => {
                    const { row, parent } = node;
                    if (row.item !== group[i].item) slots.set(group[i].item, row.item);
                    node.hidden = !!parent && (parent.hidden || collapsed.has(parent.row.key));
                    if (node.hidden) used.hidden.add(row.item);
                    if (node.depth || node.children.length) decorate(node, collapsed, toggle, used.decorations);
                });
            }
        }

        if (!slots.size) continue;
        used.containers.add(container);
        container.setAttribute("data-kft-stack", "");
        // 保持原生“显示更多”、分隔符和其他列表项的相对位置。
        const elements = Array.from(container.children);
        elements.forEach((el, i) => {
            const item = slots.get(el) ?? el;
            item.style.setProperty("--kft-position", String(i));
            item.setAttribute("data-kft-ordered", "");
            used.ordered.add(item);
        });
    }
    for (const el of used.hidden) el.setAttribute("data-kft-hidden", "");
    return used;
}

function clear(previous, keep) {
    if (!previous) return;
    for (const el of previous.decorations) if (!keep?.decorations.has(el)) el.remove();
    for (const item of previous.hidden) if (!keep?.hidden.has(item)) item.removeAttribute("data-kft-hidden");
    for (const el of previous.containers) if (!keep?.containers.has(el)) el.removeAttribute("data-kft-stack");
    for (const item of previous.ordered) {
        if (keep?.ordered.has(item)) continue;
        item.removeAttribute("data-kft-ordered");
        item.style.removeProperty("--kft-position");
        if (!item.getAttribute("style")) item.removeAttribute("style");
    }
}

module.exports = { ROOT, ROW, TITLE, ATTRIBUTES, CSS, collectRows, render, clear };
