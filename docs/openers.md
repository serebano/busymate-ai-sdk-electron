# Openers: a first message for the screen the person is on

An opener is a short message (one to three bubbles) with up to four quick replies that your workspace sets for a screen in the Console, for example "Questions about the plans?" on your Plans screen. The SDK fetches the one for the screen the person is on, offers it above the chat button and, on a tap, opens the chat already started from that opener and the reply they chose. From SDK 1.1.0.

## At a glance

- **On by default.** `openers: false` opts out. The workspace's Console Openers settings decide what shows; a workspace without openers costs one small request per screen at most (`204`, cached for the launch).
- **You do:** call `chat.setScreen(...)` when the visible screen changes (or pass `screen:` once).
- **Caps** (stored in the app's user-data folder): one opener per app launch, three per rolling week, none for seven days after a dismiss. Limits returned by the Console take precedence.
- **Small windows:** when the Console turns on "small screens: badge only", a window narrower than 480 px shows the badge without the bubbles (`chat.bubblesVisible`; the ready-made launcher reports its window width, with your own UI call `chat.setWindowWidth(px)` on every resize).
- **Follow-ups first:** while an unread follow-up waits, the opener waits (it is not shown and not counted).

```js
const chat = createBusymateChatWindow({ url, assistant: "acme", appId, account, mint, screen: "Home" });
chat.setScreen("Plans");                       // whenever the visible screen changes
chat.onOpener((opener) => { /* BusymateOpener | null: your own UI */ });
chat.reportOpener("shown");                    // after you draw it
chat.reportOpener("tapped", 1);                // bubble (no index) or quick reply (0-based): opens the chat seeded
chat.reportOpener("dismissed");                // the x: starts the quiet period
// Opt out or tune:
createBusymateChatWindow({ /* ... */ openers: false });
createBusymateChatWindow({ /* ... */ openers: { caps: { perVisit: 1, perWeek: 2, quietDaysAfterDismiss: 14 }, testing: false } });
```

The ready-made launcher draws the bubbles for you: see [unread.md](unread.md#the-optional-launcher-your-renderer).

## Screens

`setScreen` takes a key you choose ("Plans", "Checkout", "Order/123"): trimmed, at most 120 characters of letters, digits and ` _ . / : -`; anything else counts as "" (no opener). The same key twice does nothing. A new key cancels the pending request or timer of the old screen and hides an opener that was showing. Pass `null` or "" when no opener should show. Target `screen:Plans` in the Console for `setScreen("Plans")`; keys that start with `/` stay paths.

## What the SDK does

1. `GET <chat origin>/api/openers/v1?a=<assistant>&p=<screen>&l=<locale>&r=<0|1 returning>&s=electron[&v=<visitor token>]` with `X-Busymate-SDK: electron/<version>` and `If-None-Match`. No cookies, redirects refused, 8 s timeout. `204` means no opener; `304` keeps the cached one; anything else, a malformed body or more than 8 KB means no opener. Nothing is logged. The locale comes from the chat URL's `locale` parameter.
2. Reusable answers are cached in memory per screen, locale and token for five minutes (32 entries); `private` / `no-store` answers are never reused; token changes discard them.
3. The trigger decides when: `delay` waits that many seconds (0 to 60); `scroll` and `exit` have no desktop signal and show at once.
4. When your UI draws it, `reportOpener("shown")` sends `POST /api/openers/v1/event` (`e = shown`); a bubble tap sends `tapped`, a quick reply `tapped` with `i` = its index, the x `dismissed`. Each event once per opener, with the `variant_id` the server chose. Text/plain, fire and forget, no retry.
5. A tap consumes the opener and reloads the chat with `opener=<id>.<render>` (and `reply=<index>`) in its URL, once; the server writes the opener's messages (and the reply as the first message) into the thread. Opener text is never written to disk.
6. Sign-out: `chat.resetVisitor()` clears the token, any pending or shown opener and the cache.

## API

| Member | What it does |
|---|---|
| `openers` (option) | Default true; `false` or `{ enabled: false }` opts out; `{ caps, testing }` tunes. |
| `screen` (option), `chat.setScreen(key)` | The screen the person is on. |
| `chat.opener` / `chat.onOpener(fn)` | The opener to show, or null; `fn` is called at once. |
| `chat.reportOpener(event, replyIndex?)` | `shown`, `tapped`, `dismissed`; returns false when ignored. |
| `chat.badge` | Larger of unread count and the opener's bubble count. |

Testing mode: `openers: { testing: true }` previews a workspace whose Openers are in Testing; impressions stay test traffic and never enter the learning counters. Console limits (`caps`, `followups_win`) from the server answer override the SDK defaults.
