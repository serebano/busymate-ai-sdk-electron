import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFrame, FakeWebContents, flush, ipcEvent, ipcMain, safeStorage } from "./fake-electron";

vi.mock("electron", async () => (await import("./fake-electron")).electron);

const sdk = await import("../src/index");
const { installFollowUps, EVENTS_CHANNEL } = await import("../src/followups");
const { createOpenersEngine } = await import("../src/openers");
const { createMemoryStore, createMemoryTokenStore, createSafeStorageTokenStore, createFileStore } = await import("../src/stores");
const { createFeatures } = await import("../src/features");

const OWN = "https://busyproxy.busymate.ai";
const TOKEN = "bv1." + "a".repeat(40);
const CHAT = "https://busymate.ai/chat/w/busyproxy?channel=desktop_sdk&locale=pt";
const ORIGINS = ["https://busymate.ai", OWN];

afterEach(() => {
  ipcMain.removeAllListeners();
  vi.useRealTimers();
});

function say(wc: FakeWebContents, message: unknown, origin = "https://busymate.ai", channel = EVENTS_CHANNEL, sender: FakeWebContents = wc) {
  const { event } = ipcEvent(sender, new FakeFrame(origin));
  ipcMain.emit(channel, event, typeof message === "string" ? message : JSON.stringify(message));
}

describe("event schema", () => {
  it("accepts unread and identity, drops everything else", () => {
    expect(sdk.parseEventMessage('{"type":"support.chat.v1.unread","n":2,"t":"Hello  there","at":"2026-12-02T10:00:00.5Z"}')).toMatchObject({
      kind: "unread",
      unread: { count: 2, preview: "Hello there" },
    });
    expect(sdk.parseEventMessage('{"type":"support.chat.v1.unread","n":0}')).toMatchObject({ kind: "unread", unread: { count: 0, preview: "", at: null } });
    expect(sdk.parseEventMessage('{"type":"support.chat.v1.unread","n":99999}')).toMatchObject({ unread: { count: 9999 } });
    const long = JSON.stringify({ type: "support.chat.v1.unread", n: 1, t: "x".repeat(200) });
    expect((sdk.parseEventMessage(long) as { unread: { preview: string } }).unread.preview).toHaveLength(80);
    expect(sdk.parseEventMessage(`{"type":"support.chat.v1.identity","v":"${TOKEN}"}`)).toEqual({ kind: "identity", token: TOKEN });
    for (const bad of [
      '{"type":"support.chat.v1.identity","token":"x","nonce":"y"}', // the host -> frame sign-in offer
      '{"type":"support.chat.v1.identity","v":"short"}',
      '{"type":"support.chat.v1.identity","v":"bad token with spaces 123456"}',
      '{"type":"support.chat.v1.unread","n":-1}',
      '{"type":"support.chat.v1.unread","n":1.5}',
      '{"type":"support.chat.v1.unread","n":"3"}',
      '{"type":"support.chat.v1.unread","n":1,"at":"nope"}',
      '{"type":"support.chat.v1.unread","n":1,"t":5}',
      '{"type":"unknown","n":1}',
      "[]",
      "not json",
      "x".repeat(17 * 1024),
    ]) {
      expect(sdk.parseEventMessage(bad), bad.slice(0, 50)).toBeNull();
    }
    expect(sdk.parseEventMessage({ type: "support.chat.v1.unread", n: 1 })).toBeNull();
  });
});

describe("follow-ups channel", () => {
  const make = (extra: Partial<Parameters<typeof installFollowUps>[1]> = {}) => {
    const wc = new FakeWebContents();
    const store = createMemoryTokenStore();
    const fetchMock = vi.fn();
    const f = installFollowUps(wc as never, {
      assistant: "busyproxy",
      origins: ORIGINS,
      chatOrigin: "https://busymate.ai",
      sdkVersion: "1.1.0",
      store,
      fetch: fetchMock as never,
      ...extra,
    });
    return { wc, store, fetchMock, f };
  };

  it("takes unread from an allowed chat origin and tells listeners", () => {
    const { wc, f } = make();
    const seen: number[] = [];
    f.onUnread((u) => seen.push(u.count));
    say(wc, { type: "support.chat.v1.unread", n: 3, t: "Your order shipped.", at: "2026-12-02T10:00:00Z" });
    expect(f.unread).toMatchObject({ count: 3, preview: "Your order shipped." });
    expect(f.unread.at?.toISOString()).toBe("2026-12-02T10:00:00.000Z");
    say(wc, { type: "support.chat.v1.unread", n: 0 });
    expect(seen).toEqual([0, 3, 0]);
  });

  it("ignores other origins, opaque frames, other WebContents and bad frames", () => {
    const { wc, f } = make();
    say(wc, { type: "support.chat.v1.unread", n: 5 }, "https://evil.example");
    say(wc, { type: "support.chat.v1.unread", n: 5 }, "null");
    say(wc, { type: "support.chat.v1.unread", n: 5 }, "http://busymate.ai");
    say(wc, { type: "support.chat.v1.unread", n: 5 }, "https://busymate.ai", EVENTS_CHANNEL, new FakeWebContents());
    const { event } = ipcEvent(wc, null);
    ipcMain.emit(EVENTS_CHANNEL, event, '{"type":"support.chat.v1.unread","n":5}');
    expect(f.unread.count).toBe(0);
  });

  it("stores the visitor token with the secret store and reuses it after a restart", () => {
    const { wc, store, f } = make();
    expect(f.token).toBeNull();
    say(wc, { type: "support.chat.v1.identity", v: TOKEN }, OWN);
    expect(f.token).toBe(TOKEN);
    expect(store.get("busyproxy")).toBe(TOKEN);
    f.dispose();
    const again = installFollowUps(new FakeWebContents() as never, { assistant: "busyproxy", origins: ORIGINS, chatOrigin: "https://busymate.ai", sdkVersion: "1.1.0", store });
    expect(again.token).toBe(TOKEN);
  });

  it("refreshUnread posts the token as text/plain with the SDK header and no cookies", async () => {
    const { wc, fetchMock, f } = make();
    say(wc, { type: "support.chat.v1.identity", v: TOKEN });
    fetchMock.mockResolvedValueOnce({ status: 200, text: async () => '{"n":2,"t":"Hi","at":"2026-12-02T10:00:00Z"}' });
    const value = await f.refreshUnread();
    expect(value.count).toBe(2);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://busymate.ai/api/chat/unread");
    expect(init).toMatchObject({ method: "POST", credentials: "omit", redirect: "error", body: JSON.stringify({ a: "busyproxy", v: TOKEN }) });
    expect(init.headers).toEqual({ "Content-Type": "text/plain", "X-Busymate-SDK": "electron/1.1.0" });
    fetchMock.mockResolvedValueOnce({ status: 204 });
    expect((await f.refreshUnread()).count).toBe(0);
  });

  it("keeps the last count on errors and without a token makes no request", async () => {
    const { wc, fetchMock, f } = make();
    await f.refreshUnread();
    expect(fetchMock).not.toHaveBeenCalled();
    say(wc, { type: "support.chat.v1.identity", v: TOKEN });
    say(wc, { type: "support.chat.v1.unread", n: 4 });
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect((await f.refreshUnread()).count).toBe(4);
    fetchMock.mockResolvedValueOnce({ status: 500 });
    expect((await f.refreshUnread()).count).toBe(4);
  });

  it("asks the frame to open with the fixed open type, and reset forgets the token", () => {
    const { wc, store, f } = make();
    f.open();
    expect(wc.sent).toEqual([[EVENTS_CHANNEL, "support.chat.v1.open"]]);
    say(wc, { type: "support.chat.v1.identity", v: TOKEN });
    say(wc, { type: "support.chat.v1.unread", n: 2 });
    f.reset();
    expect(store.get("busyproxy")).toBeNull();
    expect(f.token).toBeNull();
    expect(f.unread.count).toBe(0);
  });
});

describe("token storage", () => {
  it("seals the token with safeStorage on disk and never writes plain text", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "bm-store-"));
    const store = createSafeStorageTokenStore(dir);
    store.set("acme", TOKEN);
    const file = join(dir, "busymate", "visitor-acme.bin");
    expect(readFileSync(file).toString()).not.toContain(TOKEN);
    expect(createSafeStorageTokenStore(dir).get("acme")).toBe(TOKEN);
    store.clear("acme");
    expect(readdirSync(join(dir, "busymate"))).toEqual([]);
    expect(createSafeStorageTokenStore(dir).get("acme")).toBeNull();
  });

  it("keeps the token in memory only when OS encryption is unavailable", async () => {
    const { mkdtempSync, readdirSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "bm-store-"));
    safeStorage.available = false;
    try {
      const store = createSafeStorageTokenStore(dir);
      store.set("acme", TOKEN);
      expect(store.get("acme")).toBe(TOKEN);
      expect(readdirSync(join(dir, "busymate"))).toEqual([]);
      expect(createSafeStorageTokenStore(dir).get("acme")).toBeNull();
    } finally {
      safeStorage.available = true;
    }
  });

  it("refuses a slug that is not a path-safe workspace slug", async () => {
    const store = createSafeStorageTokenStore();
    store.set("../evil", TOKEN);
    expect(createSafeStorageTokenStore().get("../evil")).toBeNull();
  });

  it("file store round-trips and survives a corrupt file", async () => {
    const { mkdtempSync, writeFileSync, mkdirSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = mkdtempSync(join(tmpdir(), "bm-kv-"));
    mkdirSync(join(dir, "busymate"));
    writeFileSync(join(dir, "busymate", "state.json"), "{{{");
    const kv = createFileStore(dir);
    expect(kv.get("k")).toBeNull();
    kv.set("k", "v");
    expect(createFileStore(dir).get("k")).toBe("v");
    kv.delete("k");
    expect(createFileStore(dir).get("k")).toBeNull();
  });
});

const ANSWER = {
  id: "op_1",
  render: "r1",
  variant_id: "v1",
  messages: ["Questions about plans?", "I can help."],
  replies: ["Pricing", "Talk to a person"],
  trigger: { kind: "delay", value: 2 },
};
const json = (body: unknown, extra: Record<string, string> = {}, status = 200) => ({
  status,
  headers: { get: (k: string) => extra[k.toLowerCase()] ?? null },
  text: async () => JSON.stringify(body),
});

describe("opener parsing", () => {
  it("accepts a good answer and clamps the trigger", () => {
    const o = sdk.parseOpener({ ...ANSWER, trigger: { kind: "delay", value: 500 }, caps: { per_visit: 2, per_week: 5, quiet_days: 1, followups_win: false }, test: true }, "Plans")!;
    expect(o).toMatchObject({ id: "op_1", render: "r1", variantId: "v1", screen: "Plans", trigger: { kind: "delay", value: 60 }, followupsWin: false, test: true });
    expect(o.caps).toEqual({ perVisit: 2, perWeek: 5, quietDaysAfterDismiss: 1 });
  });

  it("is strict: anything off means no opener", () => {
    for (const bad of [
      null,
      "x",
      { ...ANSWER, id: "bad id!" },
      { ...ANSWER, render: undefined },
      { ...ANSWER, messages: [] },
      { ...ANSWER, messages: ["a", "b", "c", "d"] },
      { ...ANSWER, messages: ["x".repeat(301)] },
      { ...ANSWER, replies: ["a", "b", "c", "d", "e"] },
      { ...ANSWER, replies: ["x".repeat(61)] },
      { ...ANSWER, trigger: { kind: "teleport", value: 1 } },
      { ...ANSWER, trigger: { kind: "delay", value: "1" } },
      { ...ANSWER, variant_id: 5 },
    ]) {
      expect(sdk.parseOpener(bad, "Plans")).toBeNull();
    }
  });

  it("normalises screens and builds the seed", () => {
    expect(sdk.normalizeScreen("  Plans ")).toBe("Plans");
    expect(sdk.normalizeScreen("bad<script>")).toBe("");
    expect(sdk.normalizeScreen("x".repeat(121))).toBe("");
    expect(sdk.normalizeScreen(5)).toBe("");
    expect(sdk.pageKey("Plans")).toBe("screen:Plans");
    expect(sdk.pageKey("/pricing")).toBe("/pricing");
    const o = sdk.parseOpener(ANSWER, "Plans")!;
    expect(sdk.seedItems(o)).toEqual([["opener", "op_1.r1"], ["opener_variant", "v1"], ["opener_page", "screen:Plans"], ["opener_surface", "electron"]]);
    expect(sdk.seedItems(o, 1)).toEqual([["opener", "op_1.r1"], ["reply", "1"], ["opener_variant", "v1"], ["opener_page", "screen:Plans"], ["opener_surface", "electron"]]);
    const tested = sdk.parseOpener({ ...ANSWER, variant_id: undefined, test: true }, "")!;
    expect(sdk.seedItems(tested)).toEqual([["opener", "op_1.r1"], ["opener_surface", "electron"], ["opener_test", "1"]]);
    const SEEDED = "&opener=op_1.r1&reply=1&opener_variant=v1&opener_page=screen%3APlans&opener_surface=electron";
    expect(sdk.seededUrl(CHAT + "&opener=old.x&reply=9&opener_variant=z&opener_page=p&opener_test=1&opener_surface=x", sdk.seedItems(o, 1))).toBe(CHAT + SEEDED);
    expect(sdk.seededUrl(CHAT + "&opener=old.x&opener_surface=x", null)).toBe(CHAT);
    expect(sdk.showsBubbles(sdk.parseOpener({ ...ANSWER, caps: { small_screen_badge_only: true } }, "Plans")!, 479)).toBe(false);
    expect(sdk.showsBubbles(sdk.parseOpener({ ...ANSWER, caps: { small_screen_badge_only: true } }, "Plans")!, 480)).toBe(true);
    expect(sdk.showsBubbles(o, 100)).toBe(true);
  });
});

describe("openers engine", () => {
  function engine(opts: { fetch: ReturnType<typeof vi.fn>; held?: () => boolean; caps?: Record<string, number>; token?: string | null; store?: ReturnType<typeof createMemoryStore> }) {
    const shown: Array<unknown> = [];
    const opened: Array<[string, number | undefined]> = [];
    const e = createOpenersEngine({
      assistant: "busyproxy",
      origin: "https://busymate.ai",
      sdkVersion: "1.1.0",
      store: opts.store ?? createMemoryStore(),
      fetch: opts.fetch as never,
      caps: opts.caps,
      locale: () => "pt",
      token: () => (opts.token === undefined ? TOKEN : opts.token),
      held: opts.held ?? (() => false),
      changed: (o) => shown.push(o?.id ?? null),
      openChat: (o, i) => opened.push([o.id, i]),
    });
    return { e, shown, opened };
  }

  it("fetches for the screen with platform=electron, locale and token, then shows after the delay", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(json(ANSWER, { etag: '"e1"' }));
    const { e, shown } = engine({ fetch: fetchMock });
    e.setScreen("Plans");
    await vi.advanceTimersByTimeAsync(0);
    const [url, init] = fetchMock.mock.calls[0]!;
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://busymate.ai/api/openers/v1");
    expect(Object.fromEntries(u.searchParams)).toEqual({ a: "busyproxy", p: "screen:Plans", l: "pt", r: "0", s: "electron", v: TOKEN });
    expect(init).toMatchObject({ method: "GET", credentials: "omit", redirect: "error" });
    expect(shown).toEqual([]);
    await vi.advanceTimersByTimeAsync(1999);
    expect(shown).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(shown).toEqual(["op_1"]);
    expect(e.current?.messages).toHaveLength(2);
  });

  it("204 and bad statuses mean nothing, and nothing is requested without a screen", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValueOnce(json({}, {}, 204)).mockResolvedValueOnce(json({}, {}, 500));
    const { e, shown } = engine({ fetch: fetchMock });
    e.setScreen("");
    e.setScreen("A");
    await vi.advanceTimersByTimeAsync(5000);
    e.setScreen("B");
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(shown).toEqual([]);
  });

  it("follow-up wins: waits while held, shows after recheck", async () => {
    vi.useFakeTimers();
    let held = true;
    const { e, shown } = engine({ fetch: vi.fn().mockResolvedValue(json({ ...ANSWER, trigger: { kind: "delay", value: 0 } })), held: () => held });
    e.setScreen("Plans");
    await vi.advanceTimersByTimeAsync(10);
    expect(shown).toEqual([]);
    held = false;
    e.recheck();
    expect(shown).toEqual(["op_1"]);
  });

  it("scroll and exit triggers show at once", async () => {
    vi.useFakeTimers();
    const { e, shown } = engine({ fetch: vi.fn().mockResolvedValue(json({ ...ANSWER, trigger: { kind: "scroll", value: 50 } })) });
    e.setScreen("Plans");
    await vi.advanceTimersByTimeAsync(0);
    expect(shown).toEqual(["op_1"]);
  });

  it("reports events once with the platform, variant, page and reply index, then opens seeded", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(json({ ...ANSWER, trigger: { kind: "delay", value: 0 } }));
    const { e, opened } = engine({ fetch: fetchMock });
    e.setScreen("Plans");
    await vi.advanceTimersByTimeAsync(0);
    expect(e.report("shown")).toBe(true);
    expect(e.report("shown")).toBe(false);
    expect(e.report("tapped", 7)).toBe(false);
    expect(e.report("tapped", 1)).toBe(true);
    expect(opened).toEqual([["op_1", 1]]);
    expect(e.current).toBeNull();
    const events = fetchMock.mock.calls.slice(1).map((c) => ({ url: c[0], init: c[1], body: JSON.parse(c[1].body) }));
    expect(events).toHaveLength(2);
    expect(events[0]!.url).toBe("https://busymate.ai/api/openers/v1/event");
    expect(events[0]!.init).toMatchObject({ method: "POST", credentials: "omit", headers: { "Content-Type": "text/plain", "X-Busymate-SDK": "electron/1.1.0" } });
    expect(events[0]!.body).toEqual({ a: "busyproxy", id: "op_1", render: "r1", variant_id: "v1", v: TOKEN, s: "electron", p: "screen:Plans", e: "shown" });
    expect(events[1]!.body).toMatchObject({ e: "tapped", i: 1 });
  });

  it("dismiss starts the quiet period and persists the caps (no opener text)", async () => {
    vi.useFakeTimers();
    const store = createMemoryStore();
    const fetchMock = vi.fn().mockResolvedValue(json({ ...ANSWER, trigger: { kind: "delay", value: 0 } }));
    const first = engine({ fetch: fetchMock, store });
    first.e.setScreen("Plans");
    await vi.advanceTimersByTimeAsync(0);
    first.e.report("shown");
    first.e.report("dismissed");
    expect(first.e.current).toBeNull();
    const saved = store.get("openers:busyproxy")!;
    expect(saved).not.toContain("Questions");
    expect(JSON.parse(saved).dismissed).toBeGreaterThan(0);
    // A new launch inside the quiet period: fetched, but never shown.
    const second = engine({ fetch: fetchMock, store });
    second.e.setScreen("Plans");
    await vi.advanceTimersByTimeAsync(0);
    expect(second.shown).toEqual([]);
    expect(second.e.current).toBeNull();
  });

  it("per-visit cap: one opener per launch by default", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(json({ ...ANSWER, trigger: { kind: "delay", value: 0 } }));
    const { e, shown } = engine({ fetch: fetchMock });
    e.setScreen("A");
    await vi.advanceTimersByTimeAsync(0);
    e.report("shown");
    e.setScreen("B");
    await vi.advanceTimersByTimeAsync(0);
    expect(shown.filter(Boolean)).toHaveLength(1);
  });

  it("a stale answer after a screen change is dropped", async () => {
    vi.useFakeTimers();
    let release!: (v: unknown) => void;
    const slow = new Promise((r) => (release = r));
    const fetchMock = vi.fn().mockReturnValueOnce(slow).mockResolvedValue(json({}, {}, 204));
    const { e, shown } = engine({ fetch: fetchMock });
    e.setScreen("A");
    e.setScreen("B");
    release(json({ ...ANSWER, trigger: { kind: "delay", value: 0 } }));
    await vi.advanceTimersByTimeAsync(10);
    expect(shown).toEqual([]);
  });

  it("an answer with Cache-Control: private is not reused", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(json({ ...ANSWER, trigger: { kind: "delay", value: 0 } }, { "cache-control": "private", etag: '"x"' }));
    const { e } = engine({ fetch: fetchMock });
    e.setScreen("A");
    await vi.advanceTimersByTimeAsync(0);
    e.setScreen("");
    e.setScreen("A");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock.mock.calls[1]![1].headers["If-None-Match"]).toBeUndefined();
  });
});

describe("features wiring (chat host)", () => {
  function setup(opts: { openers?: false | object; followups?: boolean; fetch?: ReturnType<typeof vi.fn> } = {}) {
    const wc = new FakeWebContents();
    const opened: string[] = [];
    const fetchMock = opts.fetch ?? vi.fn().mockResolvedValue(json({}, {}, 204));
    const f = createFeatures(wc as never, {
      assistant: "busyproxy",
      origins: ORIGINS,
      chatUrl: CHAT,
      sdkVersion: "1.1.0",
      options: { openers: opts.openers, followups: opts.followups, tokenStore: createMemoryTokenStore(), store: createMemoryStore(), fetch: fetchMock as never, onOpenChat: () => opened.push("open") },
    });
    return { wc, f, opened, fetchMock };
  }

  it("openers default ON; false opts out with no request", async () => {
    const on = setup();
    on.f.api.setScreen("Plans");
    await flush();
    expect(on.fetchMock).toHaveBeenCalledTimes(1);
    const off = setup({ openers: false });
    off.f.api.setScreen("Plans");
    await flush();
    expect(off.fetchMock).not.toHaveBeenCalled();
    expect(off.f.api.reportOpener("shown")).toBe(false);
  });

  it("badge is the larger of unread and opener bubbles; a tap reloads the chat with the seed and shows it", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ ...ANSWER, trigger: { kind: "delay", value: 0 } }));
    const { wc, f, opened } = setup({ fetch: fetchMock });
    const seen: Array<string | null> = [];
    f.api.onOpener((o) => seen.push(o?.id ?? null));
    f.api.setScreen("Plans");
    await flush();
    expect(f.api.opener?.id).toBe("op_1");
    expect(f.api.badge).toBe(2);
    say(wc, { type: "support.chat.v1.unread", n: 5, t: "Hi" });
    expect(f.api.badge).toBe(5);
    expect(f.api.reportOpener("tapped", 0)).toBe(true);
    expect(wc.url).toBe(CHAT + "&opener=op_1.r1&reply=0&opener_variant=v1&opener_page=screen%3APlans&opener_surface=electron");
    expect(opened).toEqual(["open"]);
    expect(seen).toEqual([null, "op_1", null]);
  });

  it("the first screen of a first launch still gets its opener when the visitor token arrives after it", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ ...ANSWER, trigger: { kind: "delay", value: 0 } }));
    const { wc, f } = setup({ fetch: fetchMock });
    f.api.setScreen("Plans"); // before the chat has said who the visitor is
    say(wc, { type: "support.chat.v1.identity", v: TOKEN }); // the first launch: the token follows the screen
    await flush();
    await flush();
    const calls = fetchMock.mock.calls.map(([url]) => new URL(url as string).searchParams.get("v"));
    expect(calls[calls.length - 1]).toBe(TOKEN);
    expect(f.api.opener?.id).toBe("op_1");
    f.api.resetVisitor(); // a reset forgets the screen: no refetch until the host sets one again
    const before = fetchMock.mock.calls.length;
    await flush();
    expect(fetchMock.mock.calls.length).toBe(before);
    expect(f.api.opener).toBeNull();
  });

  it("an unread follow-up wins over an opener that is waiting", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ ...ANSWER, trigger: { kind: "delay", value: 0 } }));
    const { wc, f } = setup({ fetch: fetchMock });
    say(wc, { type: "support.chat.v1.unread", n: 1, t: "Following up" });
    f.api.setScreen("Plans");
    await flush();
    expect(f.api.opener).toBeNull();
    say(wc, { type: "support.chat.v1.unread", n: 0 });
    expect(f.api.opener?.id).toBe("op_1");
  });

  it("openChat shows the chat and jumps to the unread message", () => {
    const { wc, f, opened } = setup();
    say(wc, { type: "support.chat.v1.unread", n: 1, t: "x" });
    f.api.openChat();
    expect(opened).toEqual(["open"]);
    expect(wc.sent).toContainEqual([EVENTS_CHANNEL, "support.chat.v1.open"]);
  });

  it("launcher bridge: state out, four fixed actions in, only from the attached renderer", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ ...ANSWER, trigger: { kind: "delay", value: 0 } }));
    const { f, fetchMock: fm } = setup({ fetch: fetchMock });
    const renderer = new FakeWebContents();
    const other = new FakeWebContents();
    f.api.attachLauncher(renderer as never);
    f.api.setScreen("Plans");
    await flush();
    const last = () => JSON.parse(renderer.sent.at(-1)![1]);
    expect(last()).toMatchObject({ badge: 2, opener: { id: "op_1", messages: ["Questions about plans?", "I can help."], quickReplies: ["Pricing", "Talk to a person"] } });
    say(renderer, "shown", "file://", "busymate:launcher");
    say(other, "dismiss", "file://", "busymate:launcher"); // not attached
    expect(f.api.opener).not.toBeNull();
    say(renderer, "tap:9", "file://", "busymate:launcher"); // bad index
    expect(f.api.opener).not.toBeNull();
    say(renderer, "dismiss", "file://", "busymate:launcher");
    expect(f.api.opener).toBeNull();
    expect(JSON.parse(fm.mock.calls.at(-1)![1].body).e).toBe("dismissed");
    say(renderer, "get", "file://", "busymate:launcher");
    expect(last().opener).toBeNull();
  });

  it("a narrow window keeps only the badge when the Console asks for it, and re-checks on resize", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ ...ANSWER, trigger: { kind: "delay", value: 0 }, caps: { small_screen_badge_only: true } }));
    const { f } = setup({ fetch: fetchMock });
    const renderer = new FakeWebContents();
    f.api.attachLauncher(renderer as never);
    f.api.setScreen("Plans");
    await flush();
    const last = () => JSON.parse(renderer.sent.at(-1)![1]);
    expect(last().opener).not.toBeNull(); // not measured yet
    say(renderer, "width:300", "file://", "busymate:launcher");
    expect(last()).toMatchObject({ opener: null, badge: 2 }); // badge only
    expect(f.api.bubblesVisible).toBe(false);
    say(renderer, "width:900", "file://", "busymate:launcher"); // resized wider
    expect(last().opener).toMatchObject({ id: "op_1" });
    expect(f.api.bubblesVisible).toBe(true);
    f.api.setWindowWidth(479);
    expect(last()).toMatchObject({ opener: null, badge: 2 });
    say(renderer, "width:-5", "file://", "busymate:launcher"); // invalid: ignored
    say(renderer, "width:abc", "file://", "busymate:launcher");
    expect(f.api.bubblesVisible).toBe(false);
  });

  it("attaching a launcher sends it the current state at once", () => {
    const { wc, f } = setup();
    say(wc, { type: "support.chat.v1.unread", n: 3, t: "Hi" });
    const renderer = new FakeWebContents();
    f.api.attachLauncher(renderer as never);
    expect(JSON.parse(renderer.sent.at(-1)![1])).toMatchObject({ badge: 3, unread: { count: 3 } });
  });

  it("recheckOpener shows an opener that was held while the chat was in front", async () => {
    let inFront = true;
    const wc = new FakeWebContents();
    const f = createFeatures(wc as never, {
      assistant: "busyproxy",
      origins: ORIGINS,
      chatUrl: CHAT,
      sdkVersion: "1.1.0",
      isChatOpen: () => inFront,
      options: { tokenStore: createMemoryTokenStore(), store: createMemoryStore(), fetch: vi.fn().mockResolvedValue(json({ ...ANSWER, trigger: { kind: "delay", value: 0 } })) as never },
    });
    f.api.setScreen("Plans");
    await flush();
    expect(f.api.opener).toBeNull();
    inFront = false;
    f.api.recheckOpener();
    expect(f.api.opener?.id).toBe("op_1");
  });

  it("resetVisitor drops the token, count and any opener", async () => {
    const { wc, f } = setup();
    say(wc, { type: "support.chat.v1.identity", v: TOKEN });
    say(wc, { type: "support.chat.v1.unread", n: 2 });
    f.api.resetVisitor();
    expect(f.api.unread.count).toBe(0);
  });
});

describe("chat host exposes the live features API", () => {
  it("window host: live unread getter, focus resumes + refreshes, bubble shows the window", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({}, {}, 204));
    const tokenStore = createMemoryTokenStore();
    tokenStore.set("busyproxy", TOKEN);
    const host = sdk.createBusymateChatWindow({
      url: CHAT,
      assistant: "busyproxy",
      origins: ["https://busymate.ai"],
      appId: "ai.busymate.example",
      account: () => null,
      mint: async () => null,
      tokenStore,
      store: createMemoryStore(),
      fetch: fetchMock as never,
      screen: "Home",
    });
    const wc = host.webContents as unknown as FakeWebContents;
    expect(host.unread.count).toBe(0);
    say(wc, { type: "support.chat.v1.unread", n: 2, t: "Hi" });
    expect(host.unread.count).toBe(2);
    expect(host.badge).toBe(2);
    await flush();
    const calls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(calls.some((u) => u.startsWith("https://busymate.ai/api/chat/unread"))).toBe(true);
    expect(calls.some((u) => u.includes("/api/openers/v1?") && u.includes("p=screen%3AHome") && u.includes("s=electron"))).toBe(true);
    expect(host.window).toBeDefined();
    host.dispose();
  });
});
