/**
 * pal on any page with one tag (docs/embed.md):
 *
 *   <script type="module" src="https://pal.lan/__pal/embed.js"></script>
 *
 * It asks pal whether this site may show it (`/__pal/embed.json`; a site
 * not yet allowed is offered in pal's Settings), then puts `<pal-bar>`
 * across the top and `<pal-panel>` in an overlay, owns the keys that open
 * them, follows the page's light or dark, and gives the page `window.pal`.
 * Anything that fails leaves the page as it was. The tag's `data-*`:
 * `token` (this site's token, off your tailnet), `bar` (`none`, or a CSS
 * selector to put the strip in instead of fixing it to the top), `keys`
 * (`panel:shift+p bar:shift+b`, `none`), `theme` (`light`, `dark`, `pal`).
 * The page's own `--pal-<token>` custom properties, or `pal.theme({...})`,
 * restyle pal to match it (docs/embed.md, "Match your site").
 */
import { define, shown, type FontFace, type PalBar, type PalEvent, type PalPanel } from "./index.js";
import { matches, parseKeys } from "./keys.js";
import { hostLayers } from "./layers.js";
import type { Pull } from "./pull.js";
import { followUpdates } from "./update.js";
import { TOKENS } from "./tokens.js";

export type PalApi = {
  /** Settles once pal is up on the page (`true`), or will not be (`false`: unreachable, not allowed, not signed in). */
  ready: Promise<boolean>;
  /** The panel opened, or closed when open. */
  toggle(): void;
  /** The panel opened, in `palette` (`ext/palette`) when given. */
  open(palette?: string): void;
  close(): void;
  /** The bar shown or hidden on this device (flipped without `on`), remembered for this site. */
  bar(on?: boolean): void;
  /** Theme tokens (`{ accent: "#0a7", radius_row: "3px" }`, or by `--pal-` name) over those the page's CSS sets; `null` clears them. */
  theme(tokens: Record<string, string> | null): void;
};

type Site = { allowed: boolean; signed: boolean; hide?: string[]; build?: string };

/** Someone typing: the key belongs to the field. */
const typing = (e: Event) => {
  const t = e.composedPath()[0];
  return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
};

const store = {
  get<T>(key: string): T | null { try { const v = localStorage.getItem(key); return v === null ? null : (JSON.parse(v) as T); } catch { return null; } },
  set(key: string, v: unknown) { try { if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage off: this visit only */ } },
};

/** A colour's lightness 0–1 as painted, `null` when it paints nothing; a canvas reads any CSS colour (`oklch()`, `color-mix()`). */
function lightness(color: string): number | null {
  const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!c) return null;
  c.canvas.width = c.canvas.height = 1;
  c.fillStyle = color;
  c.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
  return a < 128 ? null : (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** The page's own background, the first of `<body>`'s and `<html>`'s that paints. */
function background(): string | null {
  for (const el of [document.body, document.documentElement]) {
    const bg = el && getComputedStyle(el).backgroundColor;
    if (bg && lightness(bg) !== null) return bg;
  }
  return null;
}

/** Light or dark as the page looks: its background, else its `color-scheme`, else the device's. */
export function pageScheme(): "light" | "dark" {
  const bg = background();
  if (bg) return lightness(bg)! < 0.5 ? "dark" : "light";
  const cs = getComputedStyle(document.documentElement).colorScheme.trim();
  if (cs === "dark" || cs === "light") return cs;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** `accent_fg`, `accent-fg` or `--pal-accent-fg` as the custom property. */
const tokenVar = (key: string) => `--pal-${key.replace(/^--pal-/, "").replaceAll("_", "-")}`;

/**
 * A colour in a form pal takes (hex, `rgb()`, `hsl()`): any other the
 * browser reads (`oklch()`, `light-dark()` in the page's scheme, a name)
 * resolved on a probe in the page and drawn as `rgba()`; one it does not
 * read as written, for pal to name.
 */
function cssColor(v: string): string {
  if (/^(#|rgba?\(|hsla?\()/i.test(v)) return v;
  if (!CSS.supports("color", v)) return v;
  const probe = document.createElement("span");
  probe.style.cssText = "display: none";
  probe.style.color = v;
  document.body.append(probe);
  const resolved = getComputedStyle(probe).color;
  probe.remove();
  if (/^rgba?\(/.test(resolved)) return resolved;
  const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!c) return v;
  c.canvas.width = c.canvas.height = 1;
  c.fillStyle = resolved;
  c.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${+(a / 255).toFixed(3)})`;
}

/** The theme tokens the page's CSS sets on `<html>` (`--pal-accent: …`), each as the browser resolved it. */
export function pageTokens(): Record<string, string> {
  const cs = getComputedStyle(document.documentElement), out: Record<string, string> = {};
  for (const [key, kind] of Object.entries(TOKENS)) {
    const name = tokenVar(key), v = cs.getPropertyValue(name).trim();
    if (v) out[name] = kind === "colour" ? cssColor(v) : v;
  }
  return out;
}

/** The families a font stack names (`"Recursive", ui-sans-serif` is `Recursive` and `ui-sans-serif`). */
const families = (stack: string) => stack.split(",").map((f) => f.trim().replace(/^["']|["']$/g, "").toLowerCase()).filter(Boolean);

/** The page's own `@font-face` rules for `wanted` families (its readable sheets), their `url()`s made absolute. */
function pageFaces(wanted: Set<string>): FontFace[] {
  const out: FontFace[] = [];
  if (!wanted.size) return out;
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    const base = sheet.href ?? location.href;
    for (const r of rules) {
      if (!(r instanceof CSSFontFaceRule)) continue;
      const family = families(r.style.getPropertyValue("font-family"))[0];
      if (!family || !wanted.has(family)) continue;
      const src = r.style.getPropertyValue("src").replace(/url\((['"]?)([^'")]+)\1\)/g, (_m, _q, u: string) => `url("${new URL(u, base).href}")`);
      const weight = r.style.getPropertyValue("font-weight").trim(), style = r.style.getPropertyValue("font-style").trim();
      out.push({ family: r.style.getPropertyValue("font-family").trim().replace(/^["']|["']$/g, ""), src, ...(weight && { weight }), ...(style && { style }) });
    }
  }
  return out;
}

const OVERLAY_CSS = `
:host { all: initial; }
:host([hidden]) { display: none; }
[hidden] { display: none !important; }
.scrim { position: fixed; inset: 0; z-index: 2147483600; background: rgb(0 0 0 / 0.3); animation: pal-fade 120ms ease-out; }
.dialog { position: fixed; z-index: 2147483601; top: max(10vh, 16px); left: 50%; translate: -50% 0; width: min(720px, calc(100vw - 32px)); height: min(480px, calc(100dvh - max(10vh, 16px) - 16px)); border-radius: var(--pal-radius-panel, 12px); overflow: hidden; box-shadow: 0 20px 60px rgb(0 0 0 / 0.35); animation: pal-drop 140ms ease-out; }
pal-panel { height: 100%; }
.phone.scrim { top: var(--top, 0px); opacity: var(--open, 1); transition: opacity 200ms ease-out; }
.phone.dialog { translate: none; top: calc(var(--top, 0px) + 6px); left: 0; right: 0; bottom: var(--under, 0px); width: auto; height: auto; border-radius: max(var(--pal-radius-panel, 14px), 14px) max(var(--pal-radius-panel, 14px), 14px) 0 0; box-shadow: 0 -8px 30px rgb(0 0 0 / 0.3); background: var(--back, transparent); transform: translateY(var(--pull, 0px)); transition: transform 220ms cubic-bezier(0.2, 0, 0, 1); animation: pal-up 240ms cubic-bezier(0.2, 0, 0, 1); }
.phone.dialog[data-pulling] { transition: none; }
.phone.dialog[data-closing] { transform: translateY(105%); }
@keyframes pal-up { from { transform: translateY(100%); } }
@keyframes pal-fade { from { opacity: 0; } }
@keyframes pal-drop { from { opacity: 0; transform: translateY(-6px) scale(0.98); } }
`;

const HUD_CSS = `
:host { all: initial; }
div { position: fixed; z-index: 2147483602; left: 50%; bottom: calc(24px + env(safe-area-inset-bottom, 0px)); translate: -50% 0; box-sizing: border-box; max-width: calc(100vw - 32px); padding: 9px 16px; border-radius: 999px; background: #26272b; color: #f2f2f3; font: 500 14px/1.3 var(--font, system-ui, sans-serif); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; box-shadow: 0 6px 24px rgb(0 0 0 / 0.35); pointer-events: none; animation: in 140ms ease-out; }
@media (pointer: coarse) { div { bottom: calc(84px + env(safe-area-inset-bottom, 0px)); } }
@keyframes in { from { opacity: 0; transform: translateY(6px); } }
`;
const HUD_MS = 1800;

/** A phone: the main pointer a finger, the page too narrow for a floating dialog. pal's sheets are the whole width there. */
const PHONE = "(pointer: coarse) and (max-width: 759px)";

const BAR_CSS = "position: fixed; top: 0; left: 0; right: 0; box-sizing: content-box; border-top: env(safe-area-inset-top, 0px) solid transparent; z-index: 2147483500;";

function start(script: HTMLScriptElement | undefined, server: string): PalApi {
  const data = script?.dataset ?? {};
  const noBar = data.bar === "none";
  const keys = { ...parseKeys(data.keys), ...(noBar ? { bar: null } : {}) };
  const asked = data.theme === "light" || data.theme === "dark" || data.theme === "pal" ? data.theme : null;
  const place = data.bar && data.bar !== "none" && data.bar !== "top" ? data.bar : null;
  const els: (PalBar | PalPanel)[] = [];
  let coded: Record<string, string> = {}, sent: Record<string, string> = {}, faces: FontFace[] = [];
  const tokens = () => {
    const now = { ...pageTokens(), ...coded };
    if (JSON.stringify(now) === JSON.stringify(sent)) return;
    sent = now;
    faces = pageFaces(new Set([now["--pal-font-ui"], now["--pal-font-mono"]].flatMap((s) => (s ? families(s) : []))));
    for (const el of els) el.tokens(now, faces);
    overlay?.style.setProperty("--pal-radius-panel", now["--pal-radius-panel"] ?? "");
  };
  let up = false, barOn = !noBar && store.get<boolean>("pal:bar") !== false;
  let bar: PalBar | null = null, panel: PalPanel | null = null, overlay: HTMLElement | null = null, before: Element | null = null;

  const make = <T extends PalBar | PalPanel>(tag: "pal-bar" | "pal-panel"): T => {
    const el = document.createElement(tag) as T;
    el.setAttribute("server", server);
    if (data.token) el.setAttribute("token", data.token);
    el.setAttribute("links", "host");
    const t = asked ?? pageScheme();
    if (t !== "pal") el.setAttribute("theme", t);
    if (Object.keys(sent).length) el.tokens(sent, faces);
    els.push(el);
    return el;
  };

  const root = document.documentElement;
  const fit = new ResizeObserver(() => {
    const h = bar?.isConnected && !place ? bar.clientHeight : 0;
    root.style.setProperty("--pal-bar-h", `${h}px`);
    root.classList.toggle("pal-bar", h > 0);
  });

  const showBar = (on: boolean) => {
    barOn = on;
    if (!up) return;
    if (!on) { bar?.remove(); fit.disconnect(); root.style.setProperty("--pal-bar-h", "0px"); root.classList.remove("pal-bar"); return; }
    bar ??= make<PalBar>("pal-bar");
    const into = place ? document.querySelector(place) : null;
    if (place && !into) return;
    if (!place) bar.style.cssText = BAR_CSS + (background() ? `background: ${background()};` : "");
    (into ?? document.body).append(bar);
    if (!place) fit.observe(bar);
  };

  const phone = matchMedia(PHONE);
  const isOpen = () => !!overlay && !overlay.hidden && !leaving;
  let scrim: HTMLElement | null = null, dialog: HTMLElement | null = null, leaving = 0;
  const layers = hostLayers(() => (isOpen() ? (panel!.layers ? panel!.back() : close()) : bar?.back()));
  const sync = () => layers.sync(phone.matches ? (isOpen() ? 1 + panel!.layers : (bar?.layers ?? 0)) : 0);

  /** On a phone the panel is a sheet from under the strip to the keyboard. */
  const lay = () => {
    if (!overlay || !scrim || !dialog || !panel) return;
    for (const el of [scrim, dialog]) el.classList.toggle("phone", phone.matches);
    if (!phone.matches) return panel.inset(0);
    const { bottom, inset } = shown();
    overlay.style.setProperty("--top", `${bar?.isConnected && !place ? Math.max(0, bar.getBoundingClientRect().bottom) : 0}px`);
    overlay.style.setProperty("--under", `${Math.max(0, window.innerHeight - bottom)}px`);
    overlay.style.setProperty("--back", sent["--pal-bg"] ?? background() ?? "Canvas");
    panel.inset(inset);
  };
  const pull: Pull = {
    onPull(dy) {
      dialog!.dataset.pulling = "";
      overlay!.style.setProperty("--pull", `${dy}px`);
      overlay!.style.setProperty("--open", String(Math.max(0, 1 - dy / dialog!.offsetHeight)));
    },
    onDone(gone) {
      delete dialog!.dataset.pulling;
      if (gone) return close();
      overlay!.style.removeProperty("--pull");
      overlay!.style.removeProperty("--open");
    },
  };

  const close = () => {
    if (!isOpen()) return;
    if (phone.matches) {
      dialog!.dataset.closing = "";
      overlay!.style.setProperty("--open", "0");
      leaving = window.setTimeout(closed, 220);
      sync();
    } else closed();
  };
  const closed = () => {
    clearTimeout(leaving);
    leaving = 0;
    overlay!.hidden = true;
    delete dialog!.dataset.closing;
    for (const p of ["--pull", "--open"]) overlay!.style.removeProperty(p);
    panel?.reset();
    if (document.activeElement === overlay) (overlay as HTMLElement).blur();
    window.focus();
    if (before instanceof HTMLElement && before !== document.body && before.isConnected) before.focus();
    sync();
  };

  const open = (palette?: string) => {
    if (!up) return;
    if (!overlay) {
      const host = document.createElement("div");
      host.setAttribute("data-pal", "");
      const shadow = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = OVERLAY_CSS;
      scrim = document.createElement("div");
      scrim.className = "scrim";
      scrim.addEventListener("pointerdown", close);
      dialog = document.createElement("div");
      dialog.className = "dialog";
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      dialog.setAttribute("aria-label", "pal");
      panel = make<PalPanel>("pal-panel");
      panel.addEventListener("pal-dismiss", close);
      panel.addEventListener("pal-layers", sync);
      panel.pulled = pull;
      if (phone.matches) panel.setAttribute("sheet", "");
      dialog.append(panel);
      for (const t of [window, window.visualViewport]) t?.addEventListener("resize", lay);
      phone.addEventListener("change", lay);
      shadow.append(style, scrim, dialog);
      overlay = host;
      host.hidden = true;
      host.style.setProperty("--pal-radius-panel", sent["--pal-radius-panel"] ?? "");
      document.body.append(host);
    }
    if (leaving) closed();
    if (overlay.hidden) { before = document.activeElement; overlay.hidden = false; }
    if (bar?.layers) bar.close();
    lay();
    if (palette) panel!.open(palette);
    // A finger gets the list first; the keyboard comes when the field is tapped.
    if (!phone.matches) panel!.focus();
    sync();
  };

  /** A popover's HUD line over the page (the panel shows its own): the frame it came from may be closing. */
  let said: HTMLElement | null = null, saidFor = 0;
  const hud = (text: string) => {
    said?.remove();
    clearTimeout(saidFor);
    said = document.createElement("div");
    said.setAttribute("data-pal", "");
    const style = document.createElement("style"), line = document.createElement("div");
    style.textContent = HUD_CSS;
    line.textContent = text;
    line.setAttribute("role", "status");
    if (sent["--pal-font-ui"]) line.style.setProperty("--font", sent["--pal-font-ui"]);
    said.attachShadow({ mode: "open" }).append(style, line);
    document.body.append(said);
    saidFor = window.setTimeout(() => said?.remove(), HUD_MS);
  };

  const api: PalApi = {
    ready: Promise.resolve(false),
    toggle: () => (isOpen() ? close() : open()),
    open,
    close,
    bar: (on) => { if (noBar) return; const next = on ?? !barOn; store.set("pal:bar", next ? null : false); showBar(next); },
    theme: (t) => {
      coded = Object.fromEntries(Object.entries(t ?? {}).map(([k, v]) => [tokenVar(k), String(v)]));
      if (up) tokens();
    },
  };

  api.ready = (async () => {
    const url = new URL("/__pal/embed.json", server);
    if (data.token) url.searchParams.set("token", data.token);
    const ask = async (): Promise<Site | null> => {
      const r = await fetch(url, { credentials: "omit", cache: "no-store" });
      return r.ok ? r.json() : null;
    };
    const site = await ask().catch(() => null);
    if (!site?.allowed || !site.signed) return false;
    if (document.readyState === "loading") await new Promise((r) => document.addEventListener("DOMContentLoaded", r, { once: true }));
    up = true;

    const hidden = store.get<string[]>("pal:bar-hide") ?? site.hide ?? [];
    bar = make<PalBar>("pal-bar");
    if (hidden.length) bar.setAttribute("hide", hidden.join(","));
    bar.addEventListener("pal-bar-hide", (e) => store.set("pal:bar-hide", e.detail.keys));
    bar.setAttribute("opener", "");
    bar.addEventListener("pal-toggle", api.toggle);
    bar.addEventListener("pal-layers", () => { if (bar!.layers && isOpen()) close(); sync(); });
    bar.addEventListener("pal-hud", (e) => { if (!e.defaultPrevented && !e.detail.large) hud(e.detail.text); });
    showBar(barOn);

    window.addEventListener("pal-open", (e) => { if (!e.defaultPrevented) window.open((e as PalEvent<"open">).detail.url, "_blank", "noopener"); });
    window.addEventListener("keydown", (e) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape" && isOpen()) { e.preventDefault(); return close(); }
      if (typing(e)) return;
      if (keys.panel && matches(keys.panel, e)) { e.preventDefault(); api.toggle(); }
      else if (keys.bar && matches(keys.bar, e)) { e.preventDefault(); api.bar(); }
    });

    let frame = 0;
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        tokens();
        if (asked) return;
        const t = pageScheme(), bg = background();
        for (const el of els) if (el.getAttribute("theme") !== t) el.setAttribute("theme", t);
        if (bar && !place) bar.style.background = bg ?? "";
      });
    };
    tokens();
    const mo = new MutationObserver(follow);
    for (const el of [document.documentElement, document.body]) mo.observe(el, { attributes: true });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", follow);
    if (site.build) followUpdates(site.build, async () => (await ask())?.build, () => isOpen() || !!bar?.layers);
    return true;
  })().catch(() => false);
  return api;
}

declare global {
  interface Window { pal?: PalApi }
}

if (typeof document !== "undefined" && !window.pal) {
  define();
  const script = [...document.querySelectorAll<HTMLScriptElement>("script[src]")].find((s) => s.src === import.meta.url);
  window.pal = start(script, new URL(import.meta.url).origin);
}
