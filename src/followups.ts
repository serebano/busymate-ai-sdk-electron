// Follow-ups channel (main process). The hosted chat posts JSON strings to
// `window.BusymateEvents` (preload) which arrive here over IPC. Only messages
// from the chat WebContents, from a frame whose own security origin is one of
// our chat origins, at most 16 KB, with a known type and a valid schema, are
// used. The visitor token is stored with the OS secret store and never logged.
import { ipcMain, type IpcMainEvent, type WebContents } from "electron";
import type { BusymateUnread, TokenStore } from "./features-types.js";
import { isAllowedOrigin, normalizeOrigin } from "./origins.js";

export const EVENTS_CHANNEL = "busymate:events";
export const UNREAD_TYPE = "support.chat.v1.unread";
export const IDENTITY_TYPE = "support.chat.v1.identity";
export const OPEN_TYPE = "support.chat.v1.open";
const MAX_MESSAGE = 16 * 1024;
const TOKEN = /^[A-Za-z0-9._~+/=:-]{16,2048}$/;

export const NO_UNREAD: BusymateUnread = Object.freeze({ count: 0, preview: "", at: null });

/** A checked `unread` payload, or null. */
export function parseUnread(o: Record<string, unknown>): BusymateUnread | null {
  const n = o.n;
  if (typeof n !== "number" || !Number.isFinite(n) || !Number.isInteger(n) || n < 0) return null;
  if (o.t !== undefined && o.t !== null && typeof o.t !== "string") return null;
  let at: Date | null = null;
  if (o.at !== undefined && o.at !== null) {
    if (typeof o.at !== "string" || o.at.length > 40) return null;
    const date = new Date(o.at);
    if (Number.isNaN(date.getTime())) return null;
    at = date;
  }
  const count = Math.min(9999, n);
  const preview = typeof o.t === "string" ? o.t.replace(/\s+/g, " ").trim().slice(0, 80) : "";
  return count === 0 ? NO_UNREAD : { count, preview, at };
}

/** One checked message from the chat: `{kind:"unread"|"identity"}` or null (dropped). */
export function parseEventMessage(raw: unknown):
  | { kind: "unread"; unread: BusymateUnread }
  | { kind: "identity"; token: string }
  | null {
  if (typeof raw !== "string" || raw.length > MAX_MESSAGE) return null;
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const obj = o as Record<string, unknown>;
  if (obj.type === UNREAD_TYPE) {
    const unread = parseUnread(obj);
    return unread ? { kind: "unread", unread } : null;
  }
  // `identity` without `v` is the host -> frame sign-in offer of the same name: not ours.
  if (obj.type === IDENTITY_TYPE && typeof obj.v === "string" && TOKEN.test(obj.v)) return { kind: "identity", token: obj.v };
  return null;
}

export interface FollowUpsOptions {
  assistant: string;
  /** Exact origins allowed to speak on the channel. */
  origins: readonly string[];
  /** The origin of the chat URL the host loads (the unread endpoint lives there). */
  chatOrigin: string;
  sdkVersion: string;
  store: TokenStore;
  fetch?: typeof fetch;
  onUnread?: (unread: BusymateUnread) => void;
  onIdentity?: (token: string | null) => void;
}

export interface FollowUps {
  readonly unread: BusymateUnread;
  readonly token: string | null;
  onUnread(listener: (unread: BusymateUnread) => void): () => void;
  /** `POST /api/chat/unread` with the stored token. Resolves the latest value; a failure leaves the last value. */
  refreshUnread(): Promise<BusymateUnread>;
  /** Ask the chat frame to show the conversation at its newest message. */
  open(): void;
  /** Forget the token and the count (host sign-out). */
  reset(): void;
  dispose(): void;
}

export function installFollowUps(webContents: WebContents, options: FollowUpsOptions): FollowUps {
  const http = options.fetch ?? globalThis.fetch;
  const listeners = new Set<(unread: BusymateUnread) => void>();
  let unread: BusymateUnread = NO_UNREAD;
  let token: string | null = options.store.get(options.assistant);
  let inflight: Promise<BusymateUnread> | null = null;
  let disposed = false;

  const set = (next: BusymateUnread) => {
    if (next.count === unread.count && next.preview === unread.preview && next.at?.getTime() === unread.at?.getTime()) return;
    unread = next;
    options.onUnread?.(next);
    for (const listener of [...listeners]) {
      try {
        listener(next);
      } catch {
        /* a host listener threw */
      }
    }
  };

  const onMessage = (event: IpcMainEvent, raw: unknown) => {
    if (disposed || event.sender !== webContents) return;
    const origin = event.senderFrame ? normalizeOrigin(event.senderFrame.origin) : null;
    if (!isAllowedOrigin(options.origins, origin)) return;
    const message = parseEventMessage(raw);
    if (!message) return;
    if (message.kind === "unread") set(message.unread);
    else if (message.token !== token) {
      token = message.token;
      options.store.set(options.assistant, token);
      options.onIdentity?.(token);
    }
  };
  ipcMain.on(EVENTS_CHANNEL, onMessage);

  const refreshUnread = (): Promise<BusymateUnread> => {
    if (disposed || !token || typeof http !== "function") return Promise.resolve(unread);
    if (inflight) return inflight;
    const sent = token;
    inflight = (async () => {
      try {
        const response = await http(new URL("/api/chat/unread", options.chatOrigin).href, {
          method: "POST",
          headers: { "Content-Type": "text/plain", "X-Busymate-SDK": `electron/${options.sdkVersion}` },
          body: JSON.stringify({ a: options.assistant, v: sent }),
          credentials: "omit",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        });
        if (disposed || sent !== token) return unread;
        if (response.status === 204) set(NO_UNREAD);
        else if (response.status === 200) {
          const text = await response.text();
          if (text.length <= 4096) {
            const parsed = parseUnread(JSON.parse(text) as Record<string, unknown>);
            if (parsed) set(parsed);
          }
        }
      } catch {
        /* a network error leaves the last count */
      }
      return unread;
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  };

  return {
    get unread() {
      return unread;
    },
    get token() {
      return token;
    },
    onUnread(listener) {
      listeners.add(listener);
      try {
        listener(unread);
      } catch {
        /* a host listener threw */
      }
      return () => void listeners.delete(listener);
    },
    refreshUnread,
    open() {
      if (!disposed && !webContents.isDestroyed()) webContents.send(EVENTS_CHANNEL, OPEN_TYPE);
    },
    reset() {
      options.store.clear(options.assistant);
      token = null;
      options.onIdentity?.(null);
      set(NO_UNREAD);
    },
    dispose() {
      disposed = true;
      ipcMain.removeListener(EVENTS_CHANNEL, onMessage);
      listeners.clear();
    },
  };
}
