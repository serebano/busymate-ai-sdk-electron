// Settings window preload (sandboxed). Exposes a fixed set of example actions;
// the settings page never gets ipcRenderer or Node.js.
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("demo", {
  state: () => ipcRenderer.invoke("demo:state"),
  apply: (form, sessionToken) => ipcRenderer.invoke("demo:apply", form, sessionToken),
  accountChanged: (form) => ipcRenderer.invoke("demo:account-changed", form),
  closeChat: () => ipcRenderer.invoke("demo:close-chat"),
  reset: () => ipcRenderer.invoke("demo:reset"),
  setScreen: (screen) => ipcRenderer.invoke("demo:screen", screen),
  resetVisitor: () => ipcRenderer.invoke("demo:reset-visitor"),
  onLog: (callback) => {
    if (typeof callback === "function") ipcRenderer.on("demo:log", (_event, entry) => callback(entry));
  },
});

// The SDK's optional launcher (docs/unread.md): the same lines as dist/launcher-preload.js.
const launcherListeners = new Set();
ipcRenderer.on("busymate:launcher", (_event, payload) => {
  let state;
  try {
    state = JSON.parse(String(payload));
  } catch {
    return;
  }
  for (const listener of launcherListeners) listener(state);
});
contextBridge.exposeInMainWorld("busymateLauncher", {
  onState(callback) {
    if (typeof callback === "function") {
      launcherListeners.add(callback);
      ipcRenderer.send("busymate:launcher", "get");
    }
  },
  shown: () => ipcRenderer.send("busymate:launcher", "shown"),
  tap: (index) => ipcRenderer.send("busymate:launcher", typeof index === "number" ? `tap:${index}` : "tap"),
  dismiss: () => ipcRenderer.send("busymate:launcher", "dismiss"),
  // The window width in CSS px: with "small screens: badge only" a window under 480 px shows no bubbles.
  width: (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100000 && ipcRenderer.send("busymate:launcher", `width:${Math.round(n)}`),
});
