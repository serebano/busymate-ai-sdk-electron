// BusymateEvents port for the sandboxed preload (follow-ups + openers channel).
// Appended to the frozen identity preload to form `dist/preload.js` and
// `dist/preload-events.js`. The page gets `window.BusymateEvents.postMessage(string)`
// only; never ipcRenderer. App -> frame: the main process asks, this re-dispatches
// a FIXED `open` message as `window.postMessage(..., location.origin)`.
import { contextBridge, ipcRenderer } from "electron";

const CHANNEL = "busymate:events";

contextBridge.exposeInMainWorld("BusymateEvents", {
  postMessage: (message: unknown) => {
    ipcRenderer.send(CHANNEL, String(message));
  },
});

ipcRenderer.on(CHANNEL, (_event, message: unknown) => {
  if (message !== "support.chat.v1.open") return;
  try {
    window.postMessage({ type: "support.chat.v1.open" }, location.origin);
  } catch {
    /* no document yet */
  }
});
