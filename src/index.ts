// @busymate/ai-electron — official Busymate AI SDK for Electron (main process).
// Identity: frozen kit v2 bridge (`busymate.bridge/2`, build 2.0.0).
// Microphone: BusymateMicrophone wire 1, adapter 1.0.0.
// Follow-ups (unread badge + teaser) and Openers: `BusymateEvents` channel, main-process engine.

import { SDK_VERSION } from "./version.js";
export { SDK_VERSION };

/** The hosted guest chat used by the example: https://busymate.ai/chat/w/<assistant>?channel=<channel>&locale=<locale>. */
export function guestChatUrl(options: { assistant?: string; channel?: string; locale?: string } = {}): string {
  const url = new URL(`https://busymate.ai/chat/w/${encodeURIComponent(options.assistant ?? "busyproxy")}`);
  url.searchParams.set("channel", options.channel ?? "desktop_sdk");
  url.searchParams.set("locale", options.locale ?? "en");
  return url.href;
}

/** https://busymate.ai/chat/w/busyproxy?channel=desktop_sdk&locale=en */
export const DEFAULT_GUEST_CHAT_URL = guestChatUrl();

export {
  BRIDGE_BUILD,
  BRIDGE_WIRE,
  bridgePreloadPath,
  eventsPreloadPath,
  launcherPreloadPath,
  frozenCore,
  frozenMain,
  preloadPath,
  type BridgeConfig,
  type BridgeHandle,
  type MintRequest,
  type MintToken,
} from "./frozen.js";
export type {
  BusymateOpener,
  BusymateUnread,
  KeyValueStore,
  LauncherState,
  OpenerCaps,
  OpenerEventName,
  OpenerTrigger,
  TokenStore,
} from "./features-types.js";
export type { FeaturesApi, FeaturesOptions, OpenersOptions } from "./features.js";
export { parseEventMessage, parseUnread } from "./followups.js";
export { DEFAULT_CAPS, normalizeScreen, pageKey, parseOpener, seededUrl, seedItems, showsBubbles, SMALL_WINDOW_WIDTH } from "./openers.js";
export { createFileStore, createSafeStorageTokenStore } from "./stores.js";
export { allowedOrigins, isAllowedOrigin, normalizeOrigin, originOfUrl, parseExactOrigin } from "./origins.js";
export {
  MICROPHONE_ADAPTER,
  MICROPHONE_CHANNEL,
  MICROPHONE_REQUEST_TYPE,
  MICROPHONE_WIRE,
  createMicrophoneGate,
  installBusymateMicrophone,
  microphoneReply,
  parseMicrophoneRequest,
  systemMediaAccess,
  type MediaAccess,
  type MediaStatus,
  type MicrophoneEvent,
  type MicrophoneGate,
  type MicrophoneHandle,
  type MicrophoneOptions,
  type MicrophoneSource,
} from "./microphone.js";
export {
  DEFAULT_PARTITION,
  createBusymateChatView,
  createBusymateChatWindow,
  hardenWebContents,
  installBusymateChat,
  openExternalHttps,
  redact,
  resolveChatTarget,
  secureWebPreferences,
  type BusymateChatHost,
  type BusymateChatOptions,
  type BusymateChatView,
  type BusymateChatWindow,
  type BusymateHostEvent,
  type HardenOptions,
} from "./window.js";

/** Install only the frozen identity bridge on a WebContents (advanced; createBusymateChatWindow does this for you). */
export { installBusymateBridge } from "./bridge.js";
