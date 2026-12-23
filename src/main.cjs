"use strict";

const { validId, validHost } = require("./tree.cjs");

function relation(thread, id) {
    if (!validId(thread?.id) || thread.id.toLowerCase() !== id) return null;
    // 只认 Fork 字段。子代理、附属聊天和侧聊不参与会话树。
    if (thread.parentThreadId || thread.attachedToThreadId || thread.sideConversation
        || thread.source?.subAgent || thread.threadSource === "subagent") return { parentId: null };
    const parentId = thread.forkedFromId;
    if (parentId == null) return { parentId: null };
    if (!validId(parentId) || parentId.toLowerCase() === id) return null;
    return { parentId: parentId.toLowerCase() };
}

function startMain(api, ipcMain, servicesForWindow) {
    const channel = "codexpp:" + api.manifest.id + ":parent";
    const requests = new Set();
    let stopped = false;
    let warned = false;
    function unavailable(reason) {
        if (!warned && !stopped) api.log?.debug?.("Metadata unavailable", reason);
        warned = true;
        return null;
    }
    ipcMain.handle(channel, async ({ sender, senderFrame }, identity) => {
        const { hostId, threadId } = identity ?? {};
        if (stopped || !senderFrame || senderFrame !== sender.mainFrame
            || !validId(threadId) || !validHost(hostId)) return null;
        const id = threadId.toLowerCase();
        const controller = new AbortController();
        requests.add(controller);
        const timeout = setTimeout(() => controller.abort(), 8000);
        try {
            const services = servicesForWindow();
            if (services?.isTrustedIpcSender?.(sender, senderFrame) !== true) return unavailable("window");
            const registry = services.getContextForWebContents(sender)?.appServerConnectionRegistry;
            const connection = registry?.getMaybeConnection(hostId);
            if (!connection) return unavailable("connection");
            const check = connection.captureRequestLifetime?.();
            const { signal } = controller;
            const thread = await connection.readThread(id, { includeTurns: false }, { signal });
            check?.();
            if (signal.aborted || stopped || sender.isDestroyed() || sender.mainFrame !== senderFrame
                || registry.getMaybeConnection(hostId) !== connection) return null;
            return relation(thread, id);
        } catch (error) {
            return unavailable(error?.name ?? "read");
        } finally {
            clearTimeout(timeout);
            requests.delete(controller);
        }
    });
    return () => {
        stopped = true;
        ipcMain.removeHandler(channel);
        for (const request of requests) request.abort();
        requests.clear();
    };
}

module.exports = { startMain, relation };
