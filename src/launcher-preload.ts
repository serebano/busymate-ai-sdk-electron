// Preload for YOUR renderer that shows the optional launcher. Exposes
// `window.busymateLauncher` (state in, five fixed actions out). If your window
// already has a preload, copy these few lines into it. Never exposes ipcRenderer.
import { contextBridge, ipcRenderer } from "electron";

const CHANNEL = "busymate:launcher";
const listeners = new Set<(state: unknown) => void>();

ipcRenderer.on(CHANNEL, (_event, payload: unknown) => {
  let state: unknown;
  try {
    state = JSON.parse(String(payload));
  } catch {
    return;
  }
  for (const listener of listeners) {
    try {
      listener(state);
    } catch {
      /* a page listener threw */
    }
  }
});

contextBridge.exposeInMainWorld("busymateLauncher", {
  onState(callback: unknown) {
    if (typeof callback === "function") {
      listeners.add(callback as (state: unknown) => void);
      ipcRenderer.send(CHANNEL, "get");
    }
  },
  shown: () => ipcRenderer.send(CHANNEL, "shown"),
  tap: (index?: unknown) => ipcRenderer.send(CHANNEL, typeof index === "number" ? `tap:${index}` : "tap"),
  dismiss: () => ipcRenderer.send(CHANNEL, "dismiss"),
  /** The window width in CSS px (small windows may show the badge only). */
  width: (n?: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100000 && ipcRenderer.send(CHANNEL, `width:${Math.round(n)}`),
});
