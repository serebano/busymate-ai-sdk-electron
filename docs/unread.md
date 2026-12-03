# Follow-ups: unread badge and message bubble

When the workspace sends a follow-up (or the assistant answers while your chat window is hidden), the person should see it in your app. The hosted chat signals your app over a small, origin-checked channel; the SDK turns that into an unread count, a one-line preview and an optional ready-made launcher. From SDK 1.1.0.

## At a glance

- **You get:** `chat.unread` (`{ count, preview, at }`), `chat.onUnread(listener)`, `chat.refreshUnread()`, an optional launcher (round button with a count badge and a teaser bubble) for your own renderer, and secure storage of the visitor token.
- **You do:** nothing to turn it on. `createBusymateChatWindow` / `createBusymateChatView` install it. `followups: false` opts out (Openers, which are on by default, need the same channel).

```js
const chat = createBusymateChatWindow({ url, assistant: "acme", appId, account, mint,
  onOpenChat: () => mainWindow.webContents.send("show-chat") }); // optional: the SDK also shows its own window

chat.onUnread(({ count, preview }) => tray.setBadge(count));  // your own UI
await chat.refreshUnread();                                     // POST /api/chat/unread
chat.openChat();                                                // show the chat, jump to the newest message
chat.resetVisitor();                                            // on host sign-out / account switch
```

## How the channel works

1. The chat preload (`dist/preload.js`, or `dist/preload-events.js` when `microphone: false`) exposes `window.BusymateEvents = { postMessage(string) }` through `contextBridge`. The page gets nothing else: no `ipcRenderer`.
2. The hosted chat posts JSON strings: `support.chat.v1.unread` `{ n, t, at }` and `support.chat.v1.identity` `{ v }` (the visitor token). The main process accepts a message only when
   - it comes from the chat WebContents,
   - the sending frame's own security origin is exactly one of the allowed chat origins (`https://busymate.ai`, `https://<assistant>.busymate.ai`, your exact `origins`),
   - it is at most 16 KB, has a known `type` and a valid schema (`n` integer 0 to 9999, `t` at most 80 characters, `v` 16 to 2048 characters of `A-Za-z0-9._~+/=:-`).
   Everything else is dropped without a reply. An `identity` without `v` is the host-to-frame sign-in offer of the same name and is ignored.
3. Open: `chat.openChat()` asks the preload to run `window.postMessage({ type: "support.chat.v1.open" }, location.origin)` in the page; the chat scrolls to the newest message. The preload sends that one fixed message and nothing else the main process might pass.

## Visitor token and `refreshUnread`

The token is opaque, bound to the workspace and carries no personal data. It is stored with Electron `safeStorage` (macOS Keychain, Windows DPAPI, Linux libsecret/kwallet) in `<userData>/busymate/visitor-<assistant>.bin`; when OS encryption is unavailable it is kept in memory for the launch and never written as plain text. It is never logged. `chat.resetVisitor()` deletes it. Pass your own `tokenStore: { get, set, clear }` to use another secret store.

`refreshUnread()` calls `POST <chat origin>/api/chat/unread` with `Content-Type: text/plain`, header `X-Busymate-SDK: electron/<version>`, body `{"a":"<assistant>","v":"<token>"}`, no cookies, redirects refused, 8 s timeout. `204` means nothing unread; `200 {"n","t","at"}` updates the value; any other status or a network error leaves the last count. It runs automatically when the chat is created and whenever the chat window regains focus (`resume`), so the badge works even before the chat page has loaded.

## The optional launcher (your renderer)

A small chat button with a count badge, the follow-up teaser (the preview line; tap opens the chat at the message) and, when Openers is on, the opener bubbles with quick replies. Shadow DOM, light and dark, keyboard and screen-reader friendly, no inline styles (works under a strict CSP).

1. Give your renderer a preload that exposes `window.busymateLauncher`: either `preload: require("@busymate/ai-electron").launcherPreloadPath()` or copy the few lines of `src/launcher-preload.ts` into your existing preload.
2. Load the script `@busymate/ai-electron/launcher` (`dist/launcher.js`) in that page, for example with a `<script>` tag after copying it next to your page (the example app's `scripts/copy-launcher.js`). Put `<div data-busymate-launcher data-label="Chat" data-dismiss-label="Dismiss"></div>` where you want it, or let it append itself bottom right.
3. In the main process: `chat.attachLauncher(rendererWebContents)`. It returns a detach function. Only an attached renderer can send the five fixed actions (`shown`, `tap`, `dismiss`, `get`, `width`); everything is validated.

Or ignore the launcher and use `onUnread`, `badge` and `onOpener` with your own UI.

## API

| Member | What it does |
|---|---|
| `followups` (option) | Default true; `false` opts out. |
| `tokenStore`, `store` (options) | Visitor-token storage and caps storage; defaults use `safeStorage` and a JSON file in `userData`. |
| `onOpenChat` (option) | Called when a bubble, reply or the launcher asks for the chat. The SDK window host also shows and focuses its window. |
| `chat.unread` / `onUnread(fn)` | The value; `fn` is called at once with the current value and returns an unsubscribe. |
| `chat.refreshUnread()` | Ask the server now. |
| `chat.badge` | The unread count, or the opener's bubble count when larger. |
| `chat.openChat()` | Show the chat and jump to the unread message. |
| `chat.resetVisitor()` | Forget the token and count. |
| `chat.attachLauncher(wc)` | Feed the launcher in one of your renderers. |

The frozen identity bridge (wire v2, build 2.0.0) is untouched: the events port is a separate `BusymateEvents` object appended to the same preload.
