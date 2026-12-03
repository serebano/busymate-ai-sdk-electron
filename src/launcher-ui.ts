// Optional launcher for your renderer: a round chat button with a count badge,
// the follow-up teaser or the opener bubbles with quick replies. Shadow DOM,
// light/dark, keyboard and screen-reader friendly. Load it with a <script> tag
// next to a preload that exposes `window.busymateLauncher` (launcher-preload).
// Wording: set `data-label`, `data-dismiss-label` on the mount element.
interface State {
  unread: { count: number; preview: string };
  opener: { id: string; messages: string[]; quickReplies: string[] } | null;
  badge: number;
}
interface Api {
  onState(cb: (s: State) => void): void;
  shown(): void;
  tap(i?: number): void;
  dismiss(): void;
  width?(n: number): void;
}

// --e is the one elevation of everything that floats over the window (bubbles, the dismiss button, quick replies): with
// their hairline border, a tight contact shadow and a soft ambient one, so a bubble reads on a white, grey, photo or
// dark window. The website widget's values (13% black); in the dark scheme the edge is light and the shadows deepen.
const CSS = `
:host{all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483000;font:14px/1.4 system-ui,sans-serif;color-scheme:light dark;--e:0 1px 2px #0002,0 6px 20px #0002}
.w{display:flex;flex-direction:column;align-items:flex-end;gap:8px;max-width:min(320px,calc(100vw - 32px))}
.b{position:relative;background:#fff;color:#111;border:1px solid #0002;border-radius:16px 16px 4px 16px;padding:10px 12px;box-shadow:var(--e);cursor:pointer;text-align:left;font:inherit;max-width:100%}
.x{position:absolute;top:-8px;left:-8px;width:24px;height:24px;border-radius:12px;border:1px solid #0002;background:#fff;color:#111;box-shadow:var(--e);cursor:pointer;font:inherit;line-height:1}
.p{position:relative}
.p{position:relative}
.r{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}
.q{border:1px solid #0a6cff;color:#0a6cff;background:#fff;border-radius:16px;padding:6px 12px;box-shadow:var(--e);cursor:pointer;font:inherit}
.f{position:relative;width:56px;height:56px;border-radius:28px;border:0;background:#0a6cff;color:#fff;cursor:pointer;box-shadow:0 4px 16px #0004;font-size:24px}
.n{position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;border-radius:10px;background:#e5322d;color:#fff;font:600 12px/20px system-ui;text-align:center;padding:0 5px}
button:focus-visible{outline:3px solid #0a6cff;outline-offset:2px}
@media (prefers-color-scheme:dark){:host{--e:0 1px 2px #0007,0 6px 20px #0007}.b,.x,.q{background:#26262b;color:#f2f2f5;border-color:#fff3}.q{color:#7fb2ff;border-color:#7fb2ff}.f{background:#2f7dff}}
@media (prefers-reduced-motion:no-preference){.b{animation:i .2s ease-out}@keyframes i{from{opacity:0;transform:translateY(6px)}}}
`;

function mount(host: HTMLElement, api: Api): void {
  const label = host.dataset.label || "Chat";
  const dismissLabel = host.dataset.dismissLabel || "Dismiss";
  const root = host.attachShadow({ mode: "open" });
  const wrap = document.createElement("div");
  wrap.className = "w";
  try {
    // A constructed stylesheet works under a strict style-src CSP (no inline <style>).
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement("style");
    style.textContent = CSS;
    root.append(style);
  }
  root.append(wrap);
  let announced: string | null = null;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ""): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    node.className = cls;
    node.textContent = text;
    return node;
  };

  // The window's width decides whether a badge-only opener shows its bubbles (under 480 px).
  const report = () => api.width?.(window.innerWidth);
  window.addEventListener("resize", report);
  report();

  api.onState((state) => {
    wrap.replaceChildren();
    const opener = state.opener;
    if (opener) {
      wrap.setAttribute("role", "region");
      wrap.setAttribute("aria-label", label);
      const stack = el("div", "w");
      opener.messages.forEach((text, i) => {
        const bubble = el("button", "b", text);
        bubble.addEventListener("click", () => api.tap());
        if (i === 0) {
          const first = el("div", "p");
          const close = el("button", "x", "\u00d7");
          close.setAttribute("aria-label", dismissLabel);
          close.addEventListener("click", () => api.dismiss());
          first.append(bubble, close);
          stack.append(first);
        } else stack.append(bubble);
      });
      if (opener.quickReplies.length) {
        const row = el("div", "r");
        opener.quickReplies.forEach((text, i) => {
          const q = el("button", "q", text);
          q.addEventListener("click", () => api.tap(i));
          row.append(q);
        });
        stack.append(row);
      }
      wrap.append(stack);
      if (announced !== opener.id) {
        announced = opener.id;
        api.shown();
      }
    } else {
      announced = null;
      if (state.unread.count > 0 && state.unread.preview) {
        const teaser = el("button", "b", state.unread.preview);
        teaser.addEventListener("click", () => api.tap());
        wrap.append(teaser);
      }
    }
    const fab = el("button", "f", "\u{1F4AC}");
    fab.setAttribute("aria-label", state.badge > 0 ? `${label} (${state.badge})` : label);
    fab.addEventListener("click", () => api.tap());
    if (state.badge > 0) fab.append(el("span", "n", state.badge > 99 ? "99+" : String(state.badge)));
    wrap.append(fab);
  });
}

const api = (window as unknown as { busymateLauncher?: Api }).busymateLauncher;
if (api) {
  const start = () => {
    const found = document.querySelector<HTMLElement>("[data-busymate-launcher]");
    const host = found ?? document.body.appendChild(document.createElement("div"));
    if (!host.shadowRoot) mount(host, api);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
}
export {};
