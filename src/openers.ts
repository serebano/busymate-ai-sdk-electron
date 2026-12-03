// Openers engine (main process). Fetches the opener for the screen the person
// is on, applies the caps and the follow-up-wins rule, waits for the trigger,
// reports events and prepares the one-time seed for the next chat URL.
// Off => no request, no timer, no state. Opener text is never persisted.
import type { BusymateOpener, KeyValueStore, OpenerCaps, OpenerEventName, OpenerTrigger } from "./features-types.js";

export const OPENERS_PLATFORM = "electron" as const;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SCREEN = /^[A-Za-z0-9 _./:-]*$/;
const MAX_BODY = 8192;
const TIMEOUT_MS = 8000;
const DAY_MS = 86_400_000;
const CACHE_MS = 5 * 60_000;

export const DEFAULT_CAPS: Required<OpenerCaps> = { perVisit: 1, perWeek: 3, quietDaysAfterDismiss: 7 };

/** A screen key: trimmed, `[A-Za-z0-9 _./:-]`, at most 120 characters; anything else is "" (no opener). */
export function normalizeScreen(key: unknown): string {
  if (typeof key !== "string") return "";
  const trimmed = key.trim();
  return trimmed.length <= 120 && SCREEN.test(trimmed) ? trimmed : "";
}

/** `/path` stays a path, a named screen is sent as `screen:<name>`. */
export const pageKey = (screen: string): string => (screen.startsWith("/") || screen.startsWith("screen:") ? screen : "screen:" + screen);

const count = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;

function line(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
}

function strings(value: unknown, max: number, maxLen: number): string[] | null {
  if (!Array.isArray(value) || value.length > max) return null;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const text = line(item);
    if (text.length > maxLen) return null;
    if (text) out.push(text);
  }
  return out;
}

/** One checked server answer, or null (no opener). Strict: anything off means no opener. */
export function parseOpener(body: unknown, screen: string): BusymateOpener | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  if (typeof o.id !== "string" || !ID.test(o.id) || typeof o.render !== "string" || !ID.test(o.render)) return null;
  let variantId: string | null = null;
  if (o.variant_id !== undefined && o.variant_id !== null) {
    if (typeof o.variant_id !== "string" || !ID.test(o.variant_id)) return null;
    variantId = o.variant_id;
  }
  const messages = strings(o.messages, 3, 300);
  const quickReplies = o.replies === undefined ? [] : strings(o.replies, 4, 60);
  if (!messages || !messages.length || !quickReplies) return null;
  const t = o.trigger as Record<string, unknown> | null | undefined;
  if (!t || typeof t !== "object" || (t.kind !== "delay" && t.kind !== "scroll" && t.kind !== "exit")) return null;
  if (typeof t.value !== "number" || !Number.isFinite(t.value)) return null;
  const trigger: OpenerTrigger = { kind: t.kind, value: Math.min(60, Math.max(0, t.value)) };
  const c = o.caps && typeof o.caps === "object" ? (o.caps as Record<string, unknown>) : null;
  return {
    id: o.id,
    render: o.render,
    variantId,
    messages,
    quickReplies,
    trigger,
    screen,
    ...(c
      ? {
          caps: { perVisit: count(c.per_visit, 1), perWeek: count(c.per_week, 3), quietDaysAfterDismiss: count(c.quiet_days, 7) },
          followupsWin: c.followups_win !== false,
          ...(c.small_screen_badge_only === true ? { smallScreenBadgeOnly: true } : {}),
        }
      : {}),
    ...(o.test === true ? { test: true } : {}),
  };
}

/** A window narrower than this many CSS px is a small screen (the web embed's breakpoint). */
export const SMALL_WINDOW_WIDTH = 480;

/** False when the Console asks for badge-only on small screens and the window is narrower than 480 px. An unmeasured window (null) shows the bubbles. */
export function showsBubbles(opener: BusymateOpener, windowWidth: number | null): boolean {
  return !opener.smallScreenBadgeOnly || windowWidth === null || windowWidth >= SMALL_WINDOW_WIDTH;
}

/**
 * The chat URL's seeding items, in the order every SDK sends them: `opener=<id>.<render>`, `reply=<index>` for a tapped quick
 * reply, `opener_variant`, `opener_page`, then `opener_surface=electron` (the SDK pins `channel=desktop_sdk`, so the frame
 * needs the surface to seed) and `opener_test=1` for a Testing opener.
 */
export function seedItems(opener: BusymateOpener, replyIndex?: number): Array<[string, string]> {
  const items: Array<[string, string]> = [["opener", `${opener.id}.${opener.render}`]];
  if (replyIndex !== undefined) items.push(["reply", String(replyIndex)]);
  if (opener.variantId) items.push(["opener_variant", opener.variantId]);
  if (opener.screen) items.push(["opener_page", pageKey(opener.screen)]);
  items.push(["opener_surface", "electron"]);
  if (opener.test) items.push(["opener_test", "1"]);
  return items;
}

const SEED_KEYS = ["opener", "reply", "opener_variant", "opener_page", "opener_surface", "opener_test"];

/** The chat URL with the seed (and any stale seed removed). */
export function seededUrl(url: string, seed: Array<[string, string]> | null): string {
  const parsed = new URL(url);
  for (const key of SEED_KEYS) parsed.searchParams.delete(key);
  for (const [k, v] of seed ?? []) parsed.searchParams.set(k, v);
  return parsed.href;
}

interface Stored {
  shown: number[];
  dismissed: number;
}

export interface OpenersHost {
  readonly assistant: string;
  readonly origin: string;
  readonly sdkVersion: string;
  readonly caps?: OpenerCaps;
  readonly testing?: boolean;
  readonly store: KeyValueStore;
  readonly fetch?: typeof fetch;
  locale(): string;
  token(): string | null;
  /** True while an unread follow-up or the open chat wins over an opener. */
  held(opener: BusymateOpener): boolean;
  /** The opener to show changed (null = hide). */
  changed(opener: BusymateOpener | null): void;
  /** A bubble or quick reply was tapped: open the chat seeded with this opener. */
  openChat(opener: BusymateOpener, replyIndex?: number): void;
}

export interface OpenersEngine {
  setScreen(raw: unknown): void;
  report(event: OpenerEventName, replyIndex?: number): boolean;
  /** Hide without an event (the chat opened another way). */
  consume(): void;
  /**
   * The visitor token changed or was reset: drop everything that was fetched. With `refetch` (a new token
   * arrived, as on a first launch where the chat sends it after the first screen was set) the current screen
   * is asked for again, so it is not left without its opener; without it (reset) the screen is forgotten.
   */
  identityChanged(refetch?: boolean): void;
  /** The hold (unread, open chat) may have ended: show a fetched opener whose trigger already fired. */
  recheck(): void;
  readonly current: BusymateOpener | null;
  dispose(): void;
}

export function createOpenersEngine(host: OpenersHost): OpenersEngine {
  const http = host.fetch ?? globalThis.fetch;
  const caps: Required<OpenerCaps> = {
    perVisit: count(host.caps?.perVisit, DEFAULT_CAPS.perVisit),
    perWeek: count(host.caps?.perWeek, DEFAULT_CAPS.perWeek),
    quietDaysAfterDismiss: count(host.caps?.quietDaysAfterDismiss, DEFAULT_CAPS.quietDaysAfterDismiss),
  };
  const storeKey = "openers:" + host.assistant;
  let stored: Stored | null = null;
  let visitShown = 0;
  let screen = "";
  let generation = 0;
  let abort: AbortController | null = null;
  let timeout: ReturnType<typeof setTimeout> | null = null;
  let pending: BusymateOpener | null = null;
  let fired = false;
  let current: BusymateOpener | null = null;
  let reported = new Set<string>();
  const cache = new Map<string, { etag: string; opener: BusymateOpener | null; at: number }>();

  function load(): Stored {
    if (stored) return stored;
    stored = { shown: [], dismissed: 0 };
    try {
      const raw = host.store.get(storeKey);
      const parsed = raw ? (JSON.parse(raw) as Partial<Stored>) : null;
      if (parsed) {
        if (Array.isArray(parsed.shown)) stored.shown = parsed.shown.filter((n) => typeof n === "number" && Number.isFinite(n)).slice(-20);
        if (typeof parsed.dismissed === "number" && Number.isFinite(parsed.dismissed)) stored.dismissed = parsed.dismissed;
      }
    } catch {
      /* a corrupt record is ignored */
    }
    return stored;
  }

  const save = () => host.store.set(storeKey, JSON.stringify(stored));

  function capsAllow(opener: BusymateOpener): boolean {
    const s = load();
    const now = Date.now();
    const { perVisit, perWeek, quietDaysAfterDismiss } = { ...caps, ...opener.caps };
    if (visitShown >= perVisit) return false;
    if (s.shown.filter((t) => now - t < 7 * DAY_MS).length >= perWeek) return false;
    return !(s.dismissed && now - s.dismissed < quietDaysAfterDismiss * DAY_MS);
  }

  function post(opener: BusymateOpener, event: OpenerEventName, replyIndex?: number): void {
    if (typeof http !== "function") return;
    const body: Record<string, unknown> = { a: host.assistant, id: opener.id, render: opener.render };
    if (opener.variantId) body.variant_id = opener.variantId;
    const v = host.token();
    if (v) body.v = v;
    body.s = OPENERS_PLATFORM;
    body.p = pageKey(opener.screen);
    body.e = event;
    if (event === "tapped") body.i = replyIndex ?? -1;
    if (opener.test) body.x = 1;
    try {
      http(new URL("/api/openers/v1/event", host.origin).href, {
        method: "POST",
        headers: { "Content-Type": "text/plain", "X-Busymate-SDK": `electron/${host.sdkVersion}` },
        body: JSON.stringify(body),
        credentials: "omit",
        redirect: "error",
      }).catch(() => undefined);
    } catch {
      /* fire and forget: never throws into the app */
    }
  }

  function disarm(): void {
    if (timeout) clearTimeout(timeout);
    timeout = null;
  }

  function cancel(): void {
    generation++;
    abort?.abort();
    abort = null;
    disarm();
    pending = null;
    fired = false;
  }

  function hide(): void {
    if (!current) return;
    current = null;
    reported = new Set();
    host.changed(null);
  }

  function tryPresent(): void {
    if (!pending || current || !fired || host.held(pending)) return;
    if (!capsAllow(pending)) {
      pending = null;
      return;
    }
    current = pending;
    pending = null;
    reported = new Set();
    host.changed(current);
  }

  function fire(): void {
    disarm();
    fired = true;
    tryPresent();
  }

  function arm(opener: BusymateOpener): void {
    // scroll / exit have no desktop signal: they show at once, as on iOS and Android.
    if (opener.trigger.kind === "delay" && opener.trigger.value > 0) timeout = setTimeout(fire, opener.trigger.value * 1000);
    else fire();
  }

  async function request(key: string, cached: { etag: string; opener: BusymateOpener | null } | undefined, signal: AbortSignal) {
    const url = new URL("/api/openers/v1", host.origin);
    url.searchParams.set("a", host.assistant);
    url.searchParams.set("p", pageKey(key));
    url.searchParams.set("l", host.locale());
    url.searchParams.set("r", load().shown.length || load().dismissed ? "1" : "0");
    url.searchParams.set("s", OPENERS_PLATFORM);
    if (host.testing) url.searchParams.set("x", "1");
    const v = host.token();
    if (v) url.searchParams.set("v", v);
    const headers: Record<string, string> = { "X-Busymate-SDK": `electron/${host.sdkVersion}` };
    if (cached?.etag) headers["If-None-Match"] = cached.etag;
    const response = await http(url.href, { method: "GET", headers, credentials: "omit", cache: "no-store", redirect: "error", signal });
    const cacheable = !/(?:^|,)\s*(?:private|no-store)(?:\s|,|=|$)/i.test(response.headers.get("cache-control") ?? "");
    if (response.status === 304) return cacheable ? (cached ?? null) : { etag: "", opener: null as BusymateOpener | null, cacheable: false };
    if (response.status === 204) return { etag: "", opener: null as BusymateOpener | null, cacheable: true };
    if (response.status !== 200) return null;
    if (Number(response.headers.get("content-length")) > MAX_BODY) return null;
    const text = await response.text();
    if (Buffer.byteLength(text) > MAX_BODY) return null;
    const body = JSON.parse(text) as Record<string, unknown>;
    const reusable = body?.private !== true && cacheable;
    return { etag: reusable ? (response.headers.get("etag") ?? "") : "", opener: parseOpener(body, key), cacheable: reusable };
  }

  async function start(key: string): Promise<void> {
    if (typeof http !== "function") return;
    const mine = generation;
    const identity = host.token();
    const cacheKey = JSON.stringify([key, host.locale(), identity]);
    const hit = cache.get(cacheKey);
    const cached = hit && Date.now() - hit.at < CACHE_MS ? hit : undefined;
    const control = new AbortController();
    abort = control;
    const timer = setTimeout(() => control.abort(), TIMEOUT_MS);
    let answer: Awaited<ReturnType<typeof request>> | null;
    try {
      answer = await request(key, cached, control.signal);
    } catch {
      answer = null;
    } finally {
      clearTimeout(timer);
    }
    if (mine !== generation || identity !== host.token() || !answer) return;
    if (cache.size >= 32) cache.clear();
    if (answer.opener && (answer as { cacheable?: boolean }).cacheable !== false) cache.set(cacheKey, { etag: answer.etag, opener: answer.opener, at: Date.now() });
    else cache.delete(cacheKey);
    if (!answer.opener) return;
    pending = answer.opener;
    arm(answer.opener);
  }

  return {
    setScreen(raw) {
      const key = normalizeScreen(raw);
      if (key === screen) return;
      screen = key;
      cancel();
      hide();
      if (key) void start(key);
    },
    report(event, replyIndex) {
      const opener = current;
      if (!opener) return false;
      const once = event === "tapped" ? "action" : event;
      if (reported.has(once)) return false;
      if (event === "tapped" && replyIndex !== undefined && !(Number.isInteger(replyIndex) && replyIndex >= 0 && replyIndex < opener.quickReplies.length)) return false;
      if (event === "shown" && reported.size) return false;
      reported.add(once);
      const s = load();
      if (event === "shown") {
        visitShown++;
        s.shown = [...s.shown, Date.now()].slice(-20);
        save();
      } else if (event === "dismissed") {
        s.dismissed = Date.now();
        save();
      }
      post(opener, event, replyIndex);
      if (event === "dismissed") hide();
      else if (event === "tapped") {
        current = null;
        host.changed(null);
        host.openChat(opener, replyIndex);
      }
      return true;
    },
    identityChanged(refetch = false) {
      cancel();
      hide();
      cache.clear();
      if (!refetch) screen = "";
      else if (screen) void start(screen);
    },
    consume() {
      hide();
      pending = null;
      disarm();
    },
    recheck: tryPresent,
    get current() {
      return current;
    },
    dispose() {
      cancel();
      screen = "";
      current = null;
      cache.clear();
    },
  };
}
