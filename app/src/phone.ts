/**
 * The Android app around this page (android/, docs/android.md). The app is
 * a shell: it puts `window.PalApp` in pal's own frames and everything that
 * can live in the page does, so it changes with pal and not with an APK.
 * Here is all the page asks of it, and what it tells the page.
 */
import { Fzf } from "fzf";
import { ATTENTION, FREQUENT, PALETTES, sourceKey, type SourceInfo } from "./items";
import type { Hit } from "./ui";
import type { Item } from "./ui/types";

/** What the app's bridge answers (Bridge.kt); every argument travels as text. An older app lacks the newer calls. */
type Native = {
  /** `{ code, name, server, update }`. */
  about(): string;
  /** The page listens now: what waited for it follows. */
  ready(): void;
  look(json: string): void;
  haptic(kind: string): void;
  copy(text: string): void;
  open(url: string): void;
  /** Every app with a launcher icon, `[{ id, name }]`. */
  apps(): string;
  launch(id: string): void;
  appInfo(id: string): void;
  /** The icon's long-press menu, `[{ link, title }]`. */
  shortcuts(json: string): void;
  /** The search widget's chips, `[{ title, link | app, icon? }]`. */
  chips(json: string): void;
  /** A row or palette as an icon on the home screen, or a Quick Settings tile: `{ title, link, icon, key? }`; a bar item as a widget: `{ key, title }`. */
  pinHome(json: string): void;
  pinTile(json: string): void;
  pinWidget(json: string): void;
  unpinTile(slot: string): void;
  /** Runs a link that acts, on the machine (`/__pal/run`), as a tile does. */
  run(link: string): void;
  /** The phone's speech recogniser; what it heard comes back as a `search`. */
  listen(): void;
  /** Over another app (`inOver`): goes away; the text given back in place of the selection; a page of pal's in the app itself. */
  close(): void;
  replace(text: string): void;
  full(path: string): void;
  toast(text: string): void;
  keyboard(): void;
  checkUpdate(): void;
  installUpdate(): void;
  addWidget(kind: string): void;
  changeServer(): void;
};

/** Where the app's own update stands: `ready` is downloaded, checked and waiting. */
export type AppUpdate = { state: "none" | "checking" | "loading" | "ready" | "failed"; version?: string; notes?: string[]; why?: string };
export type AppAbout = { code: number; name: string; server: string; update: AppUpdate; /** Which of the newer ways out this app has, and the tiles in use. */ tiles?: { slot: string; title: string }[]; mic?: boolean };
/** What the app tells the page: a `pal://` link, the search asked for (with a text shared or selected elsewhere), its update, an app installed or removed. */
export type AppEvents = { link: string; search: { text?: string; listen?: boolean }; /** A text selected or shared elsewhere (phone-text.ts). */ text: { text: string; editable: boolean }; update: AppUpdate; apps: null; tiles: null };

const native = () => (typeof window === "undefined" ? undefined : (window as { PalApp?: Partial<Native> }).PalApp);

/** Whether this page is inside the Android app. */
export const inPhoneApp = () => !!native();
/** Whether it is the app's small window over whatever is in front (Over.kt): the search widget, a text selected, a card or a tile tapped. */
export const inOver = () => {
  if (!inPhoneApp()) return false;
  try { return new URLSearchParams(window.top!.location.search).has("over"); } catch { return false; }
};

/** A call the app may be too old for: whether it took it. */
export function tell<K extends keyof Native>(call: K, ...args: Parameters<Native[K]>): boolean {
  const f = native()?.[call] as ((...a: unknown[]) => unknown) | undefined;
  if (!f) return false;
  f(...args);
  return true;
}

function ask<T>(call: "about" | "apps", none: T): T {
  try { return JSON.parse(native()?.[call]?.() ?? "") as T; } catch { return none; }
}
export const about = () => ask<AppAbout | null>("about", null);

const heard: { [K in keyof AppEvents]?: Set<(v: AppEvents[K]) => void> } = {};
/** Hears the app; the first listener of the home page says `ready`, which hands over what waited (the link the app was opened with). */
export function onApp<K extends keyof AppEvents>(event: K, f: (v: AppEvents[K]) => void): () => void {
  if (!inPhoneApp()) return () => {};
  (window as { palPhone?: unknown }).palPhone ??= (e: keyof AppEvents, v: never) => { for (const h of heard[e] ?? []) (h as (v: never) => void)(v); };
  const set = (heard[event] ??= new Set() as never) as Set<(v: AppEvents[K]) => void>;
  set.add(f);
  return () => { set.delete(f); };
}

/** A CSS colour as `#aarrggbb`, read back off a canvas so any the browser knows works. */
function argb(c: CanvasRenderingContext2D, color: string): string {
  c.clearRect(0, 0, 1, 1);
  c.fillStyle = "#0000";
  c.fillStyle = color;
  c.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
  return `#${[a, r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

/** The tokens the app's own screens, system bars and widget are drawn from. */
const LOOK = { bg: "--pal-bg", card: "--pal-bg-elevated", fg: "--pal-fg", muted: "--pal-fg-muted", line: "--pal-line-strong", accent: "--pal-accent", accentFg: "--pal-accent-fg" };

/** pal's colours to the app, again whenever the page's change. */
export function shareLook(): () => void {
  if (!inPhoneApp()) return () => {};
  const c = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  if (!c) return () => {};
  const probe = document.body.appendChild(document.createElement("i"));
  probe.hidden = true;
  let last = "";
  const send = () => requestAnimationFrame(() => {
    const look = Object.fromEntries(Object.entries(LOOK).map(([k, v]) => { probe.style.color = `var(${v})`; return [k, argb(c, getComputedStyle(probe).color)]; }));
    const pinned = document.documentElement.dataset.theme, dark = pinned ? pinned === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    const json = JSON.stringify({ ...look, dark, pinned: !!pinned });
    if (json !== last) tell("look", (last = json));
  });
  const mo = new MutationObserver(send);
  mo.observe(document.documentElement, { attributes: true });
  const mq = matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener("change", send);
  send();
  return () => { mo.disconnect(); mq.removeEventListener("change", send); probe.remove(); };
}

// ---- the phone's own apps ---------------------------------------------------

/** The source the phone's apps are rows of; nothing of it reaches the machine. */
export const PHONE_APPS = "pal/phone";
type App = { id: string; name: string };
const MAX_APPS = 4, OPENED = "pal.phone.opened";

const fold = (s: string) => s.replace(/[ıİ]/g, "i").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Whether `q` starts the name, one of its words, or spells the words' initials: a phone's launcher finds by these, and anything looser would push pal's own rows down. */
export function namedBy(name: string, q: string): boolean {
  const n = fold(name), t = fold(q).trim(), words = n.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return !!t && (n.startsWith(t) || words.some((_, i) => words.slice(i).join(" ").startsWith(t)) || (t.length > 1 && words.map((w) => w[0]).join("").startsWith(t)));
}

/** How often each app and palette was opened on this phone, by its id or `ext/palette` key; kept on the phone. */
type Times = Record<string, number>;
const opened = (): Times => { try { return JSON.parse(localStorage.getItem(OPENED) ?? "{}"); } catch { return {}; } };
/** One more opening of `id`, every earlier one worth a little less, so what is not opened any more makes room. */
export const counted = (times: Times, id: string): Times => ({ ...Object.fromEntries(Object.entries(times).map(([k, n]) => [k, n * 0.97] as const).filter(([, n]) => n > 0.05)), [id]: (times[id] ?? 0) * 0.97 + 1 });
export function countOpened(id: string) {
  if (!inPhoneApp()) return;
  try { localStorage.setItem(OPENED, JSON.stringify(counted(opened(), id))); } catch { /* counted next time */ }
}
/** A row picked at the root counts for its palette, the machine's own rows aside (`SourceInfo.lazy`): starting an app over there is no habit of the phone's. */
export function countPicked(item: Item, sources: SourceInfo[]) { if (sources.some((s) => s.lazy && sourceKey(s) === item.palette)) countOpened(item.palette!); }

const appItem = (a: App, group: string): Item => ({ id: a.id, name: a.name, palette: PHONE_APPS, group, icon: { kind: "image", src: `/__phone/icon/${encodeURIComponent(a.id)}`, mask: "rounded" }, actions: [{ id: "open", title: "Open" }, { id: "info", title: "App info" }] });

/** The apps a query names, those opened from here most first. */
export function appHits(apps: App[], q: string, times: Times = {}): Hit[] {
  const found = apps.filter((a) => namedBy(a.name, q));
  const rank = new Map(new Fzf(found, { selector: (a) => fold(a.name) }).find(fold(q).trim()).map((r, i) => [r.item.id, i]));
  return found
    .sort((a, b) => (times[b.id] ?? 0) - (times[a.id] ?? 0) || (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99) || a.name.localeCompare(b.name))
    .slice(0, MAX_APPS)
    .map((a) => ({ item: appItem(a, "On this phone") }));
}

let installed: App[] | null = null;
onApp("apps", () => { installed = null; });
const apps = () => (installed ??= ask<App[]>("apps", []));
export const phoneApps = (q: string): Hit[] => (inPhoneApp() && q.trim() ? appHits(apps(), q, opened()) : []);

/** Runs a phone app's row; false when the row is not one. */
export function openPhoneApp(item: Item, action?: string): boolean {
  if (item.palette !== PHONE_APPS) return false;
  if (action === "info") return tell("appInfo", item.id);
  countOpened(item.id);
  return tell("launch", item.id);
}

// ---- the home screen: what the box shows before anything is typed -------------

const MAX_LEAD = 5;

/** The "Now" rows worth a phone's home: those of a palette that reads a service (`SourceInfo.lazy`: an event to join, a session waiting), not the machine's own (its clipboard, its players, its switches). */
export function homeNow(rows: Hit[], sources: SourceInfo[]): Hit[] {
  const services = new Set(sources.filter((s) => s.lazy).map(sourceKey));
  return rows.filter((h) => services.has(h.item.palette!));
}

/**
 * The empty root on the phone: what needs attention, what this phone opens
 * most (its own apps too), then the palettes. The core's Frequent and its
 * other rows count what is done at the machine, so they wait for a query.
 * Until enough was opened, palettes with something to say on a phone fill
 * in, one per extension: a service's with "Now" rows, and those on a
 * glance card.
 */
export function homeHits(hits: Hit[], sources: SourceInfo[], glance: string[], times: Times, apps: () => App[]): Hit[] {
  const palettes = hits.filter((h) => h.item.palette === PALETTES), byKey = new Map(palettes.map((h) => [h.item.id, h]));
  const ids = Object.keys(times).sort((a, b) => times[b] - times[a]);
  const own = new Map((ids.every((id) => byKey.has(id)) ? [] : apps()).map((a) => [a.id, a]));
  const row = (h: Hit, group: string): Hit => ({ ...h, item: { ...h.item, group } });
  const frequent = ids.flatMap((id) => { const p = byKey.get(id), a = own.get(id); return p ? [row(p, FREQUENT)] : a ? [{ item: appItem(a, FREQUENT) }] : []; });
  const seen = new Set(frequent.map((h) => h.item.id.split("/")[0])), carded = new Set(glance.map((k) => k.split("/")[0]));
  const suggested = [...sources.filter((s) => s.lazy && s.suggest), ...sources.filter((s) => carded.has(s.extension))]
    .flatMap((s) => { const p = byKey.get(sourceKey(s)); if (!p || seen.has(s.extension)) return []; seen.add(s.extension); return [row(p, "Suggested")]; });
  const lead = [...frequent, ...suggested].slice(0, MAX_LEAD);
  const led = new Set(lead.map((h) => h.item.id));
  return [...hits.filter((h) => h.item.group === ATTENTION), ...lead, ...palettes.filter((h) => !led.has(h.item.id))];
}
export const phoneHome = (hits: Hit[], sources: SourceInfo[], glance: string[]) => homeHits(hits, sources, glance, opened(), apps);

// ---- links --------------------------------------------------------------------

export type PhoneLink = { open?: string; query?: string; filter?: string } | { bar: string } | { settings: string } | { elsewhere: true };

/** What a `pal://` link opened on the phone does here (docs/links.md): the page's own places; a link that acts is the machine's. */
export function phoneLink(link: string): PhoneLink {
  const m = /^pal:\/\/([^?#]*)(?:\?([^#]*))?/.exec(link);
  if (!m) return { elsewhere: true };
  const q = new URLSearchParams(m[2] ?? "");
  const [route = "", ...parts] = m[1].split("/").filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  const typed = { query: q.get("q") ?? undefined, filter: q.get("filter") ?? undefined };
  if (route === "" || route === "show" || route === "toggle") return typed;
  if (route === "open" && parts.length === 2) return { open: parts.join("/"), ...typed };
  if (route === "bar" && parts.length === 2 && !q.has("action")) return { bar: parts.join("/") };
  if (route === "settings") return { settings: new URLSearchParams([["settings", ""], ...(parts[0] ? [["page", parts[0]]] : []), ...(q.get("anchor") ? [["anchor", q.get("anchor")!]] : [])]).toString() };
  return { elsewhere: true };
}
