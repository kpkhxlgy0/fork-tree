"use strict";

const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validId(value) {
    return typeof value === "string" && THREAD_ID.test(value);
}

function validHost(value) {
    return typeof value === "string" && value.length > 0 && value.length <= 512
        && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
}

function threadKey(hostId, threadId) {
    return hostId + "/" + threadId.toLowerCase();
}

// 只在同一个原生列表内连边。父项缺席时，分叉本身仍是可见的根。
function buildTree(rows) {
    const nodes = rows.map(row => ({
        row, parent: null, children: [], depth: 0, isFork: !!row.parentKey && row.parentKey !== row.key,
    }));
    const byKey = new Map();
    for (const node of nodes) {
        const { key } = node.row;
        byKey.set(key, byKey.has(key) ? null : node);
    }
    for (const node of nodes) {
        if (!node.isFork || !byKey.get(node.row.key)) continue;
        node.parent = byKey.get(node.row.parentKey) ?? null;
    }

    // 异常的环形关系不能吞掉整组会话。
    const done = new Set();
    for (const node of nodes) {
        if (done.has(node)) continue;
        const path = new Set();
        let cur = node;
        while (cur && !done.has(cur) && !path.has(cur)) {
            path.add(cur);
            cur = cur.parent;
        }
        if (path.has(cur)) {
            for (let member = cur; member;) {
                const next = member.parent;
                member.parent = null;
                member.isFork = false;
                member = next;
            }
        }
        for (const member of path) done.add(member);
    }
    const roots = [];
    for (const node of nodes) {
        if (node.parent) node.parent.children.push(node);
        else roots.push(node);
    }

    // 保持根节点和各层兄弟的原生顺序，用迭代遍历支持深层分叉。
    const ordered = [];
    const stack = roots.reverse();
    while (stack.length) {
        const node = stack.pop();
        node.depth = node.parent ? node.parent.depth + 1 : 0;
        ordered.push(node);
        for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]);
    }
    return ordered;
}

module.exports = { buildTree, validId, validHost, threadKey };
