// Follow-ups + Openers for one chat WebContents: the unread value, the opener,
// the badge, the one-time seed and the bridge to an optional launcher in the
// host's own renderer. Hosts can ignore the launcher and draw their own UI.
import { ipcMain, type IpcMainEvent, type WebContents } from "electron";
import type { BusymateOpener, BusymateUnread, KeyValueStore, LauncherState, OpenerCaps, OpenerEventName, TokenStore } from "./features-types.js";
import { installFollowUps, NO_UNREAD, type FollowUps } from "./followups.js";
import { createOpenersEngine, seedItems, seededUrl, showsBubbles, type OpenersEngine } from "./openers.js";
import { createFileStore, createSafeStorageTokenStore } from "./stores.js";

export const LAUNCHER_CHANNEL = "busymate:launcher";

export interface OpenersOptions {
  /** `false` turns Openers off. Default on: the workspace's Console settings decide what shows. */
  enabled?: boolean;
  caps?: OpenerCaps;
  /** Opt into workspace Testing mode; impressions remain test traffic. */
  testing?: boolean;
}

export interface FeaturesOptions {
  /** Unread follow-ups (badge, visitor token, `/api/chat/unread`). Default true; `false` opts out. */
  followups?: boolean;
  /** Openers. Default true; `false` opts out, an object sets caps. */
  openers?: boolean | OpenersOptions;
  /** The first screen key for Openers (see `setScreen`). */
  screen?: string;
  /** Visitor token storage. Default: Electron safeStorage in the user-data folder. */
  tokenStore?: TokenStore;
  /** Opener caps storage. Default: a JSON file in the user-data folder. */
  store?: KeyValueStore;
  /** Show your chat window or view: called when a bubble, reply or the launcher asks for the chat. */
  onOpenChat?: () => void;
  /** HTTP client (tests). */
  fetch?: typeof fetch;
}

export interface FeaturesApi {
  readonly unread: BusymateUnread;
  onUnread(listener: (unread: BusymateUnread) => void): () => void;
  /** Ask `POST /api/chat/unread` now. Resolves the latest value. */
  refreshUnread(): Promise<BusymateUnread>;
  /** The screen the person is on (a route or page key). Does nothing while Openers is off. */
  setScreen(key: string | null): void;
  readonly opener: BusymateOpener | null;
  /** False while the opener's bubbles must stay hidden: the Console asks for badge-only on small screens and the window is under 480 px. The badge still counts the opener. */
  readonly bubblesVisible: boolean;
  /** The width in CSS px of the window that shows your launcher; call it on every resize (the built-in launcher does). Updates the launcher state when the bubbles appear or hide. */
  setWindowWidth(width: number): void;
  onOpener(listener: (opener: BusymateOpener | null) => void): () => void;
  /** For your own UI: `shown` once drawn, `tapped` (optionally with the 0-based reply index) opens the chat seeded, `dismissed` starts the quiet period. */
  reportOpener(event: OpenerEventName, replyIndex?: number): boolean;
  /** The count a launcher badge should show: the unread count, or the opener's bubble count when larger. */
  readonly badge: number;
  /** Ask again whether a waiting opener may show now: call it when your chat view is hidden or loses focus (the chat window does it for you). */
  recheckOpener(): void;
  /** Show the chat (calls `onOpenChat`) and, when something is unread, jump to it. */
  openChat(): void;
  /** Forget the visitor token and the unread count (host sign-out or account change). */
  resetVisitor(): void;
  /** Feed the built-in launcher in one of your own renderers (see docs/unread.md). Returns detach. */
  attachLauncher(renderer: WebContents): () => void;
}

export interface FeaturesInternals {
  api: FeaturesApi;
  /** The app returned to the foreground. */
  resume(): void;
  dispose(): void;
}

export function chatLocale(url: string): string {
  try {
    return new URL(url).searchParams.get("locale") || "en";
  } catch {
    return "en";
  }
}

export function createFeatures(
  webContents: WebContents,
  input: {
    assistant: string;
    origins: readonly string[];
    chatUrl: string;
    sdkVersion: string;
    options: FeaturesOptions;
    isChatOpen?: () => boolean;
  },
): FeaturesInternals {
  const { options } = input;
  const openerOptions: OpenersOptions = typeof options.openers === "object" ? options.openers : {};
  const openersOn = options.openers === undefined ? true : options.openers === false ? false : openerOptions.enabled !== false;
  const followupsOn = options.followups !== false || openersOn;
  const chatOrigin = new URL(input.chatUrl).origin;
  const store = options.store ?? createFileStore();
  const tokenStore = options.tokenStore ?? createSafeStorageTokenStore();

  const openerListeners = new Set<(opener: BusymateOpener | null) => void>();
  const launchers = new Set<WebContents>();
  let current: BusymateOpener | null = null;
  let windowWidth: number | null = null;
  let followups: FollowUps | null = null;
  let engine: OpenersEngine | null = null;

  const badge = (): number => Math.max(followups?.unread.count ?? 0, current ? current.messages.length : 0);
  const state = (): LauncherState => {
    const u = followups?.unread ?? NO_UNREAD;
    return {
      unread: { count: u.count, preview: u.preview, at: u.at ? u.at.toISOString() : null },
      opener: current && showsBubbles(current, windowWidth) ? { id: current.id, messages: [...current.messages], quickReplies: [...current.quickReplies] } : null,
      badge: badge(),
    };
  };
  const push = () => {
    const payload = JSON.stringify(state());
    for (const wc of [...launchers]) {
      if (wc.isDestroyed()) launchers.delete(wc);
      else wc.send(LAUNCHER_CHANNEL, payload);
    }
  };

  followups = followupsOn
    ? installFollowUps(webContents, {
        assistant: input.assistant,
        origins: input.origins,
        chatOrigin,
        sdkVersion: input.sdkVersion,
        store: tokenStore,
        fetch: options.fetch,
        onUnread: () => {
          // A new unread follow-up wins over a pending opener; clearing it lets the opener show.
          engine?.recheck();
          push();
        },
        onIdentity: (token) => engine?.identityChanged(token !== null),
      })
    : null;

  const showChat = () => {
    try {
      options.onOpenChat?.();
    } catch {
      /* host callback threw */
    }
  };

  engine = openersOn
    ? createOpenersEngine({
        assistant: input.assistant,
        origin: chatOrigin,
        sdkVersion: input.sdkVersion,
        caps: openerOptions.caps,
        testing: openerOptions.testing,
        store,
        fetch: options.fetch,
        locale: () => chatLocale(input.chatUrl),
        token: () => followups?.token ?? null,
        held: (opener) => (opener.followupsWin !== false && (followups?.unread.count ?? 0) > 0) || input.isChatOpen?.() === true,
        changed: (opener) => {
          current = opener;
          for (const listener of [...openerListeners]) {
            try {
              listener(opener);
            } catch {
              /* a host listener threw */
            }
          }
          push();
        },
        openChat: (opener, replyIndex) => {
          // The chat starts from the opener: the seed rides on this one load only.
          if (!webContents.isDestroyed()) void webContents.loadURL(seededUrl(input.chatUrl, seedItems(opener, replyIndex))).catch(() => undefined);
          showChat();
        },
      })
    : null;
  if (engine && options.screen) engine.setScreen(options.screen);
  void followups?.refreshUnread();

  const onLauncher = (event: IpcMainEvent, raw: unknown) => {
    if (!launchers.has(event.sender) || typeof raw !== "string" || raw.length > 64) return;
    const [op, arg] = raw.split(":");
    const index = arg === undefined ? undefined : Number(arg);
    if (op === "width") {
      if (index !== undefined && Number.isInteger(index) && index >= 0 && index <= 100_000) api.setWindowWidth(index);
      return;
    }
    if (index !== undefined && !(Number.isInteger(index) && index >= 0 && index < 4)) return;
    if (op === "get") event.sender.send(LAUNCHER_CHANNEL, JSON.stringify(state()));
    else if (op === "shown") api.reportOpener("shown");
    else if (op === "tap") {
      if (current) api.reportOpener("tapped", index);
      else api.openChat();
    } else if (op === "dismiss") api.reportOpener("dismissed");
  };
  ipcMain.on(LAUNCHER_CHANNEL, onLauncher);

  const api: FeaturesApi = {
    get unread() {
      return followups?.unread ?? NO_UNREAD;
    },
    onUnread(listener) {
      return followups ? followups.onUnread(listener) : (listener(NO_UNREAD), () => undefined);
    },
    refreshUnread: () => followups?.refreshUnread() ?? Promise.resolve(NO_UNREAD),
    setScreen: (key) => engine?.setScreen(key),
    get opener() {
      return current;
    },
    get bubblesVisible() {
      return current !== null && showsBubbles(current, windowWidth);
    },
    setWindowWidth(width) {
      if (!Number.isFinite(width) || width < 0 || width === windowWidth) return;
      const before = current !== null && showsBubbles(current, windowWidth);
      windowWidth = width;
      if (before !== (current !== null && showsBubbles(current, windowWidth))) push();
    },
    onOpener(listener) {
      openerListeners.add(listener);
      listener(current);
      return () => void openerListeners.delete(listener);
    },
    reportOpener: (event, replyIndex) => engine?.report(event, replyIndex) ?? false,
    get badge() {
      return badge();
    },
    openChat() {
      engine?.consume();
      showChat();
      if ((followups?.unread.count ?? 0) > 0) followups?.open();
    },
    resetVisitor() {
      followups?.reset();
      engine?.identityChanged();
    },
    recheckOpener: () => engine?.recheck(),
    attachLauncher(renderer) {
      launchers.add(renderer);
      // The page asked for its state ("get") before it was attached and was ignored: give it the current state now.
      if (!renderer.isDestroyed()) renderer.send(LAUNCHER_CHANNEL, JSON.stringify(state()));
      renderer.once("destroyed", () => launchers.delete(renderer));
      return () => void launchers.delete(renderer);
    },
  };

  return {
    api,
    resume() {
      void followups?.refreshUnread();
      engine?.recheck();
    },
    dispose() {
      ipcMain.removeListener(LAUNCHER_CHANNEL, onLauncher);
      followups?.dispose();
      engine?.dispose();
      openerListeners.clear();
      launchers.clear();
    },
  };
}
