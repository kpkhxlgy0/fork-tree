"use strict";

let stop;

module.exports = {
    start(api) {
        module.exports.stop();
        if (api.process === "main") {
            const { ipcMain } = require("electron");
            const { startMain } = require("./src/main.cjs");
            stop = startMain(api, ipcMain, () => globalThis.__codexpp_window_services__);
        } else if (api.process === "renderer") {
            const { startRenderer } = require("./src/renderer.cjs");
            stop = startRenderer(api, document);
        }
    },

    stop() {
        stop?.();
        stop = undefined;
    },
};
