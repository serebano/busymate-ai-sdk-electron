# Changelog

## Unreleased

- License: the SDK is now MIT. Adds a `LICENSE` file; packages carry it from the next release. No SDK code or wire change.

## 1.1.2

Bubbles read on any window background (serebano/busymate-ai-src#7676). The built-in launcher's follow-up bubble, opener bubbles, dismiss button and quick replies wear one elevation: their hairline border, a tight contact shadow and a soft ambient one (`0 1px 2px, 0 6px 20px` at 13% black, the website widget's values). The quick replies and the dismiss button had no shadow. In the dark scheme the shadows deepen. `src/launcher-ui.ts` only (`dist/launcher.js` 3,317 → 3,429 B); no layout change, no asset, no request, no wire change.

## 1.1.1

Opener fix (serebano/busymate-ai-src#7676). On a first launch the chat sends the visitor token after the host set the first screen; the new token dropped the fetched opener and forgot the screen, so that first screen never got its opener. A new visitor token now asks again for the current screen (a `resetVisitor()` still forgets it). The example app's own launcher preload now forwards the window width (`width`), as `dist/launcher-preload.js` does: without it the small-window rule (badge only under 480 px) never applied in the example, found in the real-window proof. No change to the frozen identity bridge or the microphone adapter (pinned hashes unchanged).

## 1.1.0

Follow-ups and Openers (serebano/busymate-ai-src#7676).

- **Follow-ups.** The chat preload now also exposes `window.BusymateEvents = { postMessage }` (contextBridge; no `ipcRenderer`). The main process accepts `support.chat.v1.unread` and `support.chat.v1.identity` only from the chat WebContents, from a frame whose security origin is an allowed chat origin, at most 16 KB, with the schema checked, and asks the frame to open at the newest message with a fixed `support.chat.v1.open`. New on the chat host: `unread`, `onUnread`, `refreshUnread()` (`POST /api/chat/unread`, also on focus), `badge`, `openChat()`, `resetVisitor()`, `attachLauncher()`. The visitor token is stored with Electron `safeStorage` (memory only when OS encryption is unavailable), never logged. Docs: `docs/unread.md`.
- **Openers, on by default** (`openers: false` opts out): `setScreen`, `onOpener`, `reportOpener`, caps (one per launch, three a week, seven quiet days after a dismiss, Console limits win), follow-up wins, delay trigger, `GET /api/openers/v1` (`s=electron`), `POST /api/openers/v1/event`, seeding `opener=<id>.<render>[&reply=<i>]` on the chat URL after a tap. Docs: `docs/openers.md`.
- **Optional launcher** for your own renderer: `dist/launcher-preload.js` and `dist/launcher.js` (also exports `@busymate/ai-electron/launcher-preload` and `/launcher`): chat button with badge, teaser and opener bubbles with quick replies, light and dark, accessible, CSP-safe. Hosts may use the API with their own UI instead.
- New preload `dist/preload-events.js` (identity + events, no microphone) is used when `microphone: false`; the frozen identity-only preload is used only when microphone, follow-ups and openers are all off.
- The frozen identity bridge (wire v2, build 2.0.0) and the microphone adapter 1.0.0 are byte-identical to 1.0.4 (pinned hashes unchanged).
- Example app: follow-ups/openers switches, screen buttons, the launcher, and a smoke check for `BusymateEvents`.

## 1.0.4

The default hosted chat address is now `https://busymate.ai/chat/w/<assistant>` (default guest chat `https://busymate.ai/chat/w/busyproxy?channel=desktop_sdk&locale=en`), the single chat path across busymate.ai. Existing `/support/<assistant>` addresses keep working: Busymate redirects them permanently and the SDK only checks the origin, so a stored URL needs no migration. The identity wire v2 (build 2.0.0) and the microphone adapter 1.0.0 are unchanged (serebano/busymate-ai-src#6080). Distribution 1.0.3 is skipped on this platform so every Busymate SDK shares one 1.0.4 release.

## 1.0.2

Release packaging: the microphone adapter source (`microphone.ts` sha256 `d15274b9aac0c9b326d30b3bc035af79c25b04583eafe4d8f1be1bd73cc912f2`, `preload-microphone.ts` sha256 `1444678c27f4b7a73f5815e0c4b9addfaeeedb391e0e3ee4e323aad94c2a72f2`; adapter 1.0.0, wire 1) is attached to every GitHub release and listed in `SHA256SUMS`; docs link the release ([Download the adapter](docs/microphone.md#download-the-adapter)). `release-manifest.json` lists `adapterAssets` and `scripts/verify-release.py` checks them. No adapter or bridge code change (refs serebano/busymate-ai-src#2156).

## 1.0.1

The default hosted chat URL now uses `channel=desktop_sdk` (`https://busymate.ai/support/busyproxy?channel=desktop_sdk&locale=en`), the hosted product's channel for third-party desktop SDK apps. The chat loads top-level with the normal layout (no Busymate Console title-bar inset), applies `locale` on the first frame, and labels sessions "Desktop app (SDK)". `guestChatUrl()` defaults to it. Previously the default was `channel=desktop`, which is reserved for Busymate's own Console app. The frozen identity bridge build 2.0.0 and microphone adapter 1.0.0 are unchanged, and their pinned hashes are identical to 1.0.0.

## 1.0.0

First independent Electron distribution, `@busymate/ai-electron`: the frozen identity v2 bridge build 2.0.0 (core, main and preload byte-identical to `https://busymate.ai/sdk/v2/2.0.0/`), microphone adapter 1.0.0 for Electron (wire 1), and a secure chat host helper for `BrowserWindow` and `WebContentsView` (contextIsolation, sandbox, no Node.js integration, exact-origin navigation, denied window.open, renderer-crash handling). Built as ESM and CommonJS with TypeScript types; distributed as a release tarball. Hosted chat receives updates separately; your app release is needed to install or upgrade native SDK code.
