"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildTree } = require("../src/tree.cjs");
const { startMain, relation } = require("../src/main.cjs");

const id = "00000001-1000-7000-8000-000000000001";
const parentId = "00000002-1000-7000-8000-000000000002";
const fork = { id, forkedFromId: parentId };

test("orders arbitrary-depth children under the corresponding root, preserving sibling order", () => {
    const nodes = buildTree([
        { key: "c", parentKey: "b" }, { key: "other" }, { key: "b", parentKey: "a" },
        { key: "d", parentKey: "a" }, { key: "a" },
    ]);
    assert.deepEqual(nodes.map(n => [n.row.key, n.depth]), [
        ["other", 0], ["a", 0], ["b", 1], ["c", 2], ["d", 1],
    ]);
});

test("cycles, missing parents and ambiguous rows stay reachable", () => {
    const nodes = buildTree([
        { key: "a", parentKey: "b" }, { key: "b", parentKey: "a" }, { key: "c", parentKey: "a" },
        { key: "x" }, { key: "x" }, { key: "y", parentKey: "x" }, { key: "z", parentKey: "missing" },
    ]);
    assert.equal(nodes.length, 7);
    assert.deepEqual(nodes.filter(n => n.depth).map(n => n.row.key), ["c"]);
    assert.equal(nodes.at(-1).isFork, true);
    assert.equal(nodes[0].isFork, false);
});

test("only actual fork metadata produces a branch, independent of names or agent ancestry", () => {
    assert.deepEqual(relation({ ...fork, name: "completely renamed" }, id), { parentId });
    for (const thread of [{ id, name: "task (2)" }, { ...fork, parentThreadId: parentId },
        { ...fork, attachedToThreadId: parentId }, { ...fork, source: { subAgent: {} } },
        { ...fork, sideConversation: true }, { ...fork, threadSource: "subagent" }]) {
        assert.deepEqual(relation(thread, id), { parentId: null });
    }
    for (const thread of [{ ...fork, id: parentId }, { id, forkedFromId: "bad" }, { id, forkedFromId: id }, null]) {
        assert.equal(relation(thread, id), null);
    }
});

function setup(t, readThread) {
    const handlers = new Map();
    const channel = "codexpp:com.kpk.fork-tree:parent";
    const senderFrame = {};
    const sender = { mainFrame: senderFrame, isDestroyed: () => false };
    const event = { sender, senderFrame };
    const connection = { readThread };
    const registry = { getMaybeConnection: host => host === "test-host" ? connection : null };
    const services = {
        isTrustedIpcSender: (owner, frame) => owner === sender && frame === senderFrame,
        getContextForWebContents: () => ({ appServerConnectionRegistry: registry }),
    };
    const ipcMain = {
        handle: (name, handler) => handlers.set(name, handler),
        removeHandler: name => handlers.delete(name),
    };
    const stop = startMain({ manifest: require("../manifest.json") }, ipcMain, () => services);
    t.after(stop);
    return { invoke: handlers.get(channel), request: { hostId: "test-host", threadId: id },
        event, registry, services, stop, handlers };
}

test("trusted IPC reads metadata only on the exact host, returns only parent ID and stops cleanly", async t => {
    let calls = 0;
    const env = setup(t, async (thread, options, request) => {
        calls++;
        assert.equal(thread, id);
        assert.deepEqual(options, { includeTurns: false });
        assert.ok(request.signal instanceof AbortSignal);
        return { ...fork, preview: "private", name: "private" };
    });
    const { invoke, request, event } = env;
    assert.deepEqual(await invoke(event, request), { parentId });
    assert.equal(await invoke(event, { ...request, hostId: "local" }), null);
    assert.equal(await invoke(event, { ...request, threadId: "invalid" }), null);
    assert.equal(await invoke({ ...event, senderFrame: {} }, request), null);
    env.services.isTrustedIpcSender = () => false;
    assert.equal(await invoke(event, request), null);
    assert.equal(calls, 1);
    env.stop();
    assert.equal(env.handlers.size, 0);
});

test("discards a response on host replacement or hot-reload", async t => {
    for (const stop of [false, true]) {
        let finish;
        const env = setup(t, () => new Promise(resolve => { finish = resolve; }));
        const result = env.invoke(env.event, env.request);
        if (stop) env.stop();
        else env.registry.getMaybeConnection = () => ({});
        finish(fork);
        assert.equal(await result, null);
    }
});
