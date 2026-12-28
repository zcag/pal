/**
 * The shell composed from the UI kit: root search over every item, palette
 * drill-downs, detail pane, action panel, toasts. Nothing in here touches
 * Tauri; App wires the index queries, the pick and hide commands and the
 * timing marks.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ActionPanel, Confirm, Detail, Empty, Skeleton, Footer, Form, Hints, Grid, List, Panel, Presence, Search, SurfaceContext, Toast, TouchBar, View,
  followCursor, groupBySection, domId, graphemePositions, hasShortcut, isMac, shiftedArrow, useCursor, useKeys, useNavStack, useSubmitKey, type Command, type Hit, type ListHandle, type ToastSpec,
  hasSurface, anchorOf, idsOf, isMarked, markRange, markable, multiActions, pickIds, prune, step, toggle, viewCursor, viewMarks, type Selection, type SurfaceHandle, type SurfaceHost,
} from "./ui";
import { Fzf } from "fzf";
import type { Action, Detail as DetailSpec, Icon as IconSpec, FormSpec, FormValues, Item, Match, ViewNode, ViewSpec } from "./ui/types";
import { GlanceStrip, type GlanceCard } from "./ui/Glance";
import { ASK_ID, ATTENTION, FALLBACK, FREQUENT, PALETTES, RECENT_FILES, WELCOME, iconOf, sourceKey, toAction, toForm, toView, type Ctx, type Effect, type SourceInfo } from "./items";
import { linkFor } from "./links";
import { SUBMENU, menuRows, type BarMenuNode } from "./bar";
import { paletteTitle } from "./fixtures";
import { typesFirst } from "./ui/touch";
import { usePageVisible } from "./visible";

export const LIMIT = 200;
/** `pal_core::dialog::Dialog`: the file panel in front, for the root's hint. */
export type DialogInfo = { app: string; pid: number; kind: "open" | "save"; title?: string | null };
/** The empty root's hint row while a file dialog is up: Enter opens the palette that serves dialogs (its manifest's `dialog`: Files, whose rows carry "Use in dialog"), a push, nothing picked. */
export const dialogHit = (d: DialogInfo, to: SourceInfo): Hit => ({
  item: { id: "pal:dialog", name: `Type a path for the ${d.kind} panel of ${d.app}`, subtitle: `Enter opens ${to.title}; a file or folder row there has Use in dialog`, icon: { kind: "glyph", value: "\u{f0770}" }, palette: sourceKey(to), group: "Dialog", push: { extension: to.extension, palette: to.palette } },
});
const GRID_COLUMNS = 8;
const LIST_ID = "results";
/** Fixture palettes (the gallery) best browsed as tiles; a real palette declares `view` itself. */
const gridFixtures = new Set(["emoji", "iconnerd", "chars", "colors"]);
/** The shell's own actions, kept apart from an item's by the prefix. */
const BROWSE = "pal:browse", DETAIL = "pal:detail", SETTINGS = "pal:settings", REFRESH = "pal:refresh", TIPS = "pal:welcome", LINK = "pal:link", FORGET = "pal:forget", CLEAR = "pal:clear", COMPACT = "pal:compact", BIG = "pal:big", CORNER = "pal:corner", MISSING = "pal:missing";
const CLEAR_ACTION: Action = { id: CLEAR, title: "Clear selection", icon: { kind: "glyph", value: "×" }, section: "pal" };
const OPEN: Action = { id: "open", title: "Open" };
/** The missing card's one action: Turn on for one turned off, Install for one a registry offers here, none otherwise (or while it runs). */
const missingAction = (v: MissingLevel): Action | undefined =>
  !v.info || v.phase === "busy" || v.phase === "ready" ? undefined : v.info.state === "disabled" ? { id: MISSING, title: "Turn on" } : v.info.state === "not_installed" && v.info.installable ? { id: MISSING, title: "Install" } : undefined;
/** The card's words: what is missing, what to do, and how it went. */
export function missingCard(v: MissingLevel): { title: string; hint?: string; note?: string } {
  const name = v.info?.title ?? v.extension;
  const title = v.info?.state === "disabled" ? `${name} is turned off` : v.info?.state === "installed" ? name : `${name} isn't installed`;
  if (v.phase === "busy") return { title, hint: v.info?.state === "disabled" ? "Turning it on…" : "Installing…" };
  if (v.phase === "ready") return { title, hint: "Opening…" };
  const hint = !v.info ? undefined : v.info.state === "disabled" ? "Its palettes and hotkeys do nothing until it is turned on." : v.info.state === "unknown" ? "No registry you follow lists it." : v.info.installable ? v.info.tagline : v.info.blocked ? `It can't be installed here: ${v.info.blocked}.` : "It can't be installed here.";
  return { title, hint, note: v.phase === "error" ? v.error : undefined };
}
/** After the last keystroke at the root, before the inline and fallback sections are asked for (the local hits paint first; a keystroke inside this cancels the ask). */
const ROOT_DEBOUNCE = 120;
/** Synthetic sources (`pal/*`) never carry a ranking to reset and are not palettes to jump into. */
const isShell = (key: string) => key.startsWith("pal/");

/** What the Launcher reads of `[general]` (`usePrefs` in core.ts); the defaults are the config's. */
export type Prefs = {
  /** `alias_space`: a palette's alias (or name, or one-word title) and a space jump into it. */
  aliasSpace: boolean;
  /** `backspace_back`: Backspace with nothing typed goes back a level, after the row's own Backspace action. */
  backspaceBack: boolean;
  /** `fallbacks_always`: the fallback rows under the hits too, not only when nothing matched. */
  fallbacksAlways: boolean;
  /** How many of them go right under the first section when something did match (the Android app's one box for everything); the late ones are not asked for. */
  fallbacksLead?: number;
  /** `search_history`: Up at the top of an empty root recalls the last queries. */
  searchHistory: boolean;
  /** `now`: the palette ids whose `suggest()` rows lead the empty root, in order. */
  now: string[];
  /** `compact`: the narrow panel (560 px, 32 px rows), no detail pane, the footer folded into the search row. */
  compact: boolean;
};
const DEFAULT_PREFS: Prefs = { aliasSpace: true, backspaceBack: true, fallbacksAlways: false, searchHistory: true, now: [], compact: false };

/**
 * The palette a typed word names for the alias-and-space jump: its config
 * alias first, else its palette name, else its title (one word, any case),
 * each only when exactly one palette answers to it. Never a shell source
 * or a view palette (nothing to type into).
 */
export function aliasTarget(sources: SourceInfo[], word: string): SourceInfo | undefined {
  const w = word.trim().toLowerCase();
  if (!w) return undefined;
  const real = sources.filter((s) => !isShell(sourceKey(s)) && s.view !== "view");
  const one = (pick: (s: SourceInfo) => boolean) => { const m = real.filter(pick); return m.length === 1 ? m[0] : undefined; };
  const exact = one((s) => s.alias?.toLowerCase() === w) ?? one((s) => s.palette.toLowerCase() === w) ?? one((s) => s.title.toLowerCase() === w);
  if (exact) return exact;
  // An extension's name reaches its search: `tela ` opens tela's input palette with live results (the one input palette, else its one palette).
  const ofExt = (name: string) => { const ext = real.filter((s) => s.extension.toLowerCase() === name); const inp = ext.filter((s) => s.input); return inp.length === 1 ? inp[0] : ext.length === 1 ? ext[0] : undefined; };
  const byName = ofExt(w);
  if (byName) return byName;
  // A prefix of two letters or more that only one target answers to (`em ` for Emoji, `tel ` for tela's search): a palette by alias, name or title, or an extension by name.
  if (w.length < 2) return undefined;
  const targets = new Set<SourceInfo>(real.filter((s) => [s.alias, s.palette, s.title].some((t) => t?.toLowerCase().startsWith(w))));
  // An extension whose name starts with the word stands for its search, ahead of its own palettes (`tel ` is tela's search, not "tela Pages").
  for (const name of new Set(real.map((s) => s.extension.toLowerCase()))) {
    if (!name.startsWith(w)) continue;
    for (const t of targets) if (t.extension.toLowerCase() === name) targets.delete(t);
    const t = ofExt(name);
    if (t) targets.add(t);
  }
  return targets.size === 1 ? [...targets][0] : undefined;
}

/** The fallback rows with the late ones (`lateFallback`) under the "Search the web" row, else first, in the section the core named. */
export function withLate(fallback: Hit[], late: Hit[]): Hit[] {
  if (!late.length || !fallback.length) return fallback;
  const group = fallback[0].item.group;
  const at = fallback.findIndex((h) => h.item.palette === FALLBACK && h.item.id === "web") + 1;
  return [...fallback.slice(0, at), ...late.map((h) => ({ ...h, item: { ...h.item, group } })), ...fallback.slice(at)];
}

/**
 * The root's rows in order. Typed: the inline sections (each under its
 * palette's title), the index's hits (under their palettes), then the
 * fallback rows (only with nothing else, unless `always`; else the first
 * `lead` of them under the first section). Empty: the
 * welcome tips, what needs attention (a failed extension), the
 * extensions' suggestions ("Now", "Clipboard"), the Frequent rows, the
 * recently used files, then the rest as the core ordered it. A row's
 * `group` is its section; else its palette's title.
 */
export function rootHits(query: string, found: Hit[], inline: Hit[], fallback: Hit[], suggested: Hit[], always: boolean, titleOf: (key: string) => string, lead = 0): Hit[] {
  const label = (h: Hit): Hit => ({ ...h, item: { ...h.item, section: h.item.group ?? titleOf(h.item.palette!) } });
  if (query) {
    const rows = [...inline, ...found].map(label);
    if (rows.length === 0 || always) return [...rows, ...fallback.map(label)];
    const next = rows.findIndex((h) => h.item.section !== rows[0].item.section);
    const at = next < 0 ? rows.length : next;
    return [...rows.slice(0, at), ...fallback.slice(0, lead).map(label), ...rows.slice(at)];
  }
  const welcome = found.filter((h) => h.item.palette === WELCOME);
  const rest = found.filter((h) => h.item.palette !== WELCOME);
  const attention = rest.filter((h) => h.item.group === ATTENTION);
  const frequent = rest.filter((h) => h.item.group === FREQUENT);
  const recent = rest.filter((h) => h.item.group !== FREQUENT && h.item.palette === RECENT_FILES);
  const others = rest.filter((h) => h.item.group !== FREQUENT && h.item.group !== ATTENTION && h.item.palette !== RECENT_FILES);
  return [...welcome, ...attention, ...suggested, ...frequent, ...recent, ...others].map(label);
}

/**
 * A palette level is keyed by `sourceKey`; `args` when an `Effect.push`
 * opened it (its rows come from the extension, listed with them). A show
 * level is a detail to read, nothing to search. A view level is a render
 * tree from a view palette: `spec` is absent while the tree is on its way,
 * and every pick from it usually brings the next one. A form level is an
 * `Effect.form` from a pick on `from` with `action`: its submit is a pick
 * on that item (or the form's own `id`) carrying the values; `key` tells
 * one form from the next at the same depth, so the fields never keep a
 * gone form's text.
 * A menu level is a bar item's `nodes` menu (`bar.ts`): its rows are
 * fixed, filtered by the query, a submenu row pushes another; a pick is
 * the row's action on the item (`palette` is the item's key, no source).
 * With `pick` it is `pal pick`'s picker (`pickLevel`): the same fixed rows,
 * Enter answers `onPickReply` with the row's id (or every marked one when
 * `multi`) and nothing is picked from an extension.
 */
export type Level =
  | { kind: "root" }
  | { kind: "palette"; palette: string; args?: unknown; /** The crumb, when the push named one (`Effect.push.title`: the folder being browsed). */ title?: string; /** The search box's, when the push named one. */ placeholder?: string }
  | { kind: "show"; detail: DetailSpec; title?: string; /** The palette the shown item came from: its tile in the crumb and the footer. */ palette?: string; /** A preview: what its actions pick (a row, or the view it came from), with the ctx of the level it was opened on; one run closes it. */ from?: Item; ctx?: Ctx; actions?: Action[]; /** The previewed row declares no actions: its pick carries none, as Enter on it would. */ bare?: true; /** The lazy rest of a row's detail is on its way. */ loading?: boolean }
  | { kind: "view"; palette: string; args?: unknown; spec?: ViewSpec; /** The crumb, when `palette` is not a source (a bar item's key). */ title?: string }
  | { kind: "form"; palette: string; args?: unknown; spec: FormSpec; from: Item; action?: string; key: number; /** The marked rows of the multi pick that opened it (`ctx.ids`): its submit runs over them too. */ ids?: string[] }
  | { kind: "menu"; key: string; title: string; rows: Item[]; submenus: Record<string, BarMenuNode[]>; pick?: { token: number; multi: boolean } }
  | MissingLevel;

/**
 * A push or a link into an extension that is not loaded (docs/design/distribution.md,
 * "Nothing silently inert"): a card that says so, with Install or Turn on
 * as its Enter. `palette` is the key the push named (absent when a link
 * named the extension alone), opened once the extension is in, with what
 * the push carried; `info` is what the store says of it, asked on arrival.
 */
export type MissingLevel = { kind: "missing"; extension: string; palette?: string; args?: unknown; query?: string; title?: string; from: MissingFrom; info?: MissingInfo; phase: "idle" | "busy" | "ready" | "error"; error?: string };
/**
 * What the shell knows of a missing extension, the core's `Missing` shape
 * (a deep link's payload) or built from the store's state for a push:
 * listed and installable (`registry` it installs from), listed but not for
 * here (`blocked`), turned off, or known to no registry.
 */
export type MissingInfo = { title: string; icon?: IconSpec; tagline?: string; state: "not_installed" | "disabled" | "installed" | "unknown"; installable?: boolean; blocked?: string; registry?: string };
/** Where the missing card came from, for the install's usage count. */
export type MissingFrom = "store" | "deeplink";

/**
 * The extension a palette key names when nothing of it is loaded: its
 * instance key (`gmail@work` for `gmail@work/inbox`). Undefined while no
 * source is known yet (startup), for a shell source or a bar item's key,
 * and for an extension that is loaded (a palette of it switched off is not
 * a missing extension).
 */
export function missingExtension(key: string, sources: SourceInfo[]): string | undefined {
  if (!sources.length || isShell(key) || key.startsWith("bar:") || sources.some((s) => sourceKey(s) === key)) return undefined;
  const ext = key.split("/")[0];
  return ext && !sources.some((s) => s.extension === ext) ? ext : undefined;
}

/** A menu level for a bar item's `nodes`. */
export const menuLevel = (key: string, title: string, nodes: BarMenuNode[]): Level => ({ kind: "menu", key, title, ...menuRows(key, nodes) });
/** The key the picker's rows carry as their palette (no source: nothing is picked from an extension). */
export const PICK = "pick";
/** One row of `pal pick` as the core relays it (`Row` in pick.rs). */
/** A game level's panel (core `PanelMode`, compact.rs): usual size, most of the screen, or smaller in a corner. */
export type PanelMode = "normal" | "big" | "corner";
export type PickRow = { id: string; name: string; subtitle?: string; icon?: unknown };
/** A picker level for `pal pick` (pick.rs): the rows as given, one Pick action each (a multi one, so marked rows go together). */
export const pickLevel = (token: number, title: string, rows: PickRow[], multi: boolean): Level => ({
  kind: "menu", key: PICK, title, submenus: {}, pick: { token, multi },
  rows: rows.map((r) => ({ id: String(r.id), name: String(r.name ?? r.id), subtitle: r.subtitle, icon: iconOf(r.icon, String(r.name ?? r.id)), palette: PICK, actions: [{ id: "pick", title: "Pick", multi: true }] })),
});
/** The item a pick from a view level is addressed to: the view's `id`, else this. */
const VIEW_ID = "view";
/**
 * The view level on top, as the shell is told (`onViewOpen`, `ViewShown`
 * in the SDK): a view palette's by its source, a bar item's own `{ view }`
 * level by the item's id; `id` is the tree's `View.id` (`view` unless set).
 */
export type ViewOpen = { extension: string; palette?: string; bar?: string; id: string };
/**
 * A push for an open view level (`pal://view`, views.rs): `spec`, a whole
 * `ViewSpec` or `{ tree }` alone with the level's actions, title and input
 * kept (`ViewUpdate` in the SDK); `post`, a message for the level's
 * surface page (`ViewPost`); `shown`, the level shown or hidden with its
 * window, for that page too.
 */
export type ViewUpdate = { extension: string; palette?: string | null; bar?: string | null; id?: string | null; spec?: ViewSpec | { tree: ViewNode; touch?: ViewSpec["touch"] }; post?: { pal: string; data?: unknown; key?: unknown; value?: unknown }; shown?: boolean };
/** Where a surface page's calls go (App wires the host): its URL on the extension's `ext://` origin, and a call the host answers for that level. */
export type SurfaceBridge = { url(extension: string, src: string): string; call(level: { extension: string; palette: string; args?: unknown }, method: string, params: Record<string, unknown>): Promise<unknown> };
/** A bar item's own level (BarPage's `levelOf`) keys its `palette` as `bar:ext/item`: a source key is `ext/palette`, and an extension may name a bar item after one of its palettes (github's prs, issues, notifications), so the bare key would resolve to the palette and a pick would go there. */
export const barKey = (key: string) => `bar:${key}`;
/** The bar item a level's `palette` key names, when it is one. */
const barOf = (key: string): { extension: string; bar: string } | undefined => { if (!key.startsWith("bar:")) return; const k = key.slice(4), i = k.indexOf("/"); return i > 0 ? { extension: k.slice(0, i), bar: k.slice(i + 1) } : undefined; };
/** Keys a view level holds while a pick is on its way, at most; a fast typist's letters, not a held key. */
const VIEW_QUEUE = 4;
/** What a view level does with a key, queued while a pick is in flight and run against the tree the reply brings; `submit` and `cancel` are the `View.input` field's Enter and Escape. */
type ViewCommand = Extract<Command, { type: "primary" | "secondary" | "shortcut" | "key" }> | { type: "submit" } | { type: "cancel" } | { type: "action"; id: string; values?: FormValues };

/** After the cursor rests on a lazy item: wait this long before asking, and this much longer before the skeleton shows. */
const DETAIL_DEBOUNCE = 100, DETAIL_SKELETON_AFTER = 150;

export type LauncherHandle = {
  reset(): void;
  /** Straight into a palette (its `sourceKey`), from a palette hotkey; `hold` from the switcher's chord (switcher.rs): the level lists flat, the cursor lands on row 2 (plus `steps`, the presses the chord took before the panel showed) and `switch` drives it. */
  open(palette: string, opts?: { hold?: boolean; steps?: number }): void;
  /** The switcher (`pal://switch`) while a hold is on: `step` moves the cursor with wrap, `commit` runs the primary action of the row under it (hides when there is none); a commit before the level's rows have landed waits for them. */
  switch(cmd: { step?: number; commit?: boolean }): void;
  /** The search box set to `q` at the current level (a `pal://open` link's `?q=`). */
  type(q: string): void;
  /** The palette level's filter set to `id` (a `pal://open` link's `?filter=`); nothing outside a palette with filters. */
  filter(id: string): void;
  /** A pick's answer from elsewhere (a `pal://run` or `pal://<ext>/<route>` link, deeplink.rs `deliver`): applied as if `item` had been picked here, at a level opened with `args`. */
  apply(item: Item, effect: Effect, args?: unknown): void;
  /** A toast from outside a pick (a `pal://toast` link while the panel is up). */
  toast(spec: ToastSpec): void;
  /** Focus back on the search box (after a card outside the Launcher closes). */
  /** `asked`: someone asked for the field (a host page's `focus()`), so a touch screen raises its keyboard too. */
  focus(asked?: boolean): void;
  /** The bottom level swapped for `level` (the bar popover opening on an item): the stack dropped, or kept with only the bottom replaced (`inPlace`, the item rendered again while showing). */
  start(level: Level, inPlace?: boolean): void;
  /** The panel was shown again where it was (pop to root kept the level): what depends on the moment is asked again (the Now section, the history). */
  shown(): void;
  /** A push for a view level (`pal://view`): the level of that source (and `id`, when given) anywhere in the stack takes the spec in place; nothing when there is none. */
  update(u: ViewUpdate): void;
  /** A trigger fired (`pal://trigger`): a view level on top whose palette lists it under `on` asks for its tree again. */
  trigger(name: string): void;
  /** A link named an extension that is not loaded (the core's `DEEPLINK {missing}`): the root, then its card, with what the core said of it when given (else the store is asked). */
  missing(extension: string, palette?: string, info?: MissingInfo): void;
  /** One layer off the top, as a browser's back takes it: the confirm or the actions open, else the level. */
  back(): void;
};

export type LauncherProps = {
  /** Palettes in the index, load order; empty until the host has listed one. */
  sources?: SourceInfo[];
  /** Top hits for `q`, over one palette or all of them; `ctx` is the level's filter and args. A host-listed level may show rows early through `onPartial` (`ctx.partial` in the palette) before the answer. */
  search?: (q: string, scope?: SourceInfo, ctx?: Ctx, onPartial?: (h: Hit[]) => void) => Promise<Hit[]>;
  /** The root's inline rows for `q` (the palettes whose `match` accepts it), each row's `group` its palette's title; asked after the local hits, debounced. */
  inline?: (q: string) => Promise<Hit[]>;
  /** The root's fallback rows for `q`, ordered and grouped by the core; shown when nothing else matched (or always, `prefs.fallbacksAlways`). */
  fallback?: (q: string) => Promise<Hit[]>;
  /** The fallback rows that come later (the extensions' `lateFallback`, web suggestions): asked once the fallback section shows, placed under its "Search the web" row. */
  lateFallback?: (q: string) => Promise<Hit[]>;
  /** The empty root's suggestions (the extensions' `suggest()`), each row's `group` its section; asked on every show of the empty root. */
  suggest?: (now: string[]) => Promise<Hit[]>;
  /** The search history, newest first, for Up at the top of an empty root. */
  history?: () => Promise<string[]>;
  /** The open or save panel the app in front has up (`dialog_detect`), asked with the suggestions: the empty root's "Dialog" hint leads into Files. */
  dialog?: () => Promise<DialogInfo | null>;
  /** "Reset ranking for this item": forgets the row's frecency; resolves to whether there was any. The action is only offered when given. */
  onForget?: (item: Item) => Promise<boolean> | boolean;
  /** `[general]` as it bears on the panel; the defaults when absent. */
  prefs?: Prefs;
  /** The rest of a lazy item's detail (`Item.lazyDetail`), merged over the inline one. */
  detail?: (item: Item, ctx?: Ctx) => Promise<DetailSpec>;
  /** The tree a view palette (`SourceInfo.view === "view"`) opens with; asked again every `SourceInfo.refresh` seconds and on its `on` triggers while the level is on top. */
  view?: (scope: SourceInfo, ctx?: Ctx) => Promise<ViewSpec>;
  /** The view level on top changed (pushed, popped, covered, its tree landed): what it is now, or null. The shell tells the extension (`view/shown`, `view/hidden`) and routes pushes by it. */
  onViewOpen?: (open: ViewOpen | null) => void;
  /** A game surface's page and its calls; without it a `surface` node draws an empty body. */
  surface?: SurfaceBridge;
  /** Bumped when the index or the ranking changed underneath; re-runs the search. */
  version?: number;
  /** The bottom level: the root, or (the bar popover) an item's level with no root under it. */
  start?: Level;
  /** Gallery only: search these in the webview instead of `sources`/`search`. */
  items?: Item[];
  /** `action` is the item's own action id; absent for the default action of an item that declares none. What it returns is read as an `Effect` (toast, push, show). */
  onPick: (item: Item, query: string, action?: string, ctx?: Ctx) => void | Effect | Promise<unknown>;
  onHide: () => void;
  /** Opens the settings window; the action is only offered when given. */
  onSettings?: () => void;
  /** Lists `scope` again now (everything at the root), past any ttl; the action is only offered when given. */
  onRefresh?: (scope?: SourceInfo) => void;
  /** Brings the first-run tips (the `pal/welcome` source) back; offered at the root while they are hidden. */
  onWelcome?: () => void;
  /** Copies a `pal://` link for what is on screen (the "Copy deep link" action, `links.ts`); the action is only offered when given. */
  onLink?: (link: string) => void;
  /** `pal pick`'s answer (a `pickLevel`): the chosen ids, or `null` for Escape. */
  onPickReply?: (token: number, ids: string[] | null) => void;
  /** Flips `general.compact` (cmd+shift+m, the "Compact mode" action); the action is only offered when given. */
  onCompact?: () => void;
  /** A game level's panel (compact.rs): `palette` alone is its remembered mode, with `mode` that mode (remembered); neither is normal. Resolves to the mode applied. Offered on a game's level only (cmd+shift+f big, cmd+shift+j corner). */
  onPanelMode?: (palette?: string, mode?: PanelMode) => Promise<PanelMode>;
  /** A design's fitted panel (Panel `onFit`): the window takes the height (`panel_fit`); absent, the panel sizes itself (the gallery). */
  onPanelFit?: (height: number | null) => void;
  /** The switcher's level is drawn with the cursor where the hold put it: the shell shows the window now (`panel_reveal`), so the level before never flashes. */
  onHoldDrawn?: () => void;
  /** The glance strip's cards (`glance_items`): the chosen bar items as they are now, drawn over the empty root where the design shows the strip. */
  glance?: { key: string; label: string; title?: string; count?: number; tooltip?: string; icon?: unknown; urgent?: boolean; progress?: number; lines?: { text: string; action?: string }[] }[];
  /** A glance card's click or ⌥1–⌥4: the item's own click (`glance_open`); with `line`, that line's action. */
  onGlance?: (key: string, line?: number) => void;
  /** Sidebar mode: every row wears its number without cmd held, and cmd+N runs row N instead of moving the cursor to it (the number is the pick). */
  ordinals?: boolean;
  mark?: (name: string, t: number) => void;
  /** What the store says of an extension a push or a link named that is not loaded; without it such a push opens an empty level as before. */
  missing?: (extension: string) => Promise<MissingInfo>;
  /** Install (or, for one turned off, turn on) a missing extension; resolves once it is loaded, rejects with the reason. */
  onInstallMissing?: (extension: string, info: MissingInfo, from: MissingFrom) => Promise<void>;
  /** A palette was entered, by its `ext/palette` key (the usage counts, `usage_opened`). */
  onOpened?: (palette: string) => void;
  /** The core's confirm card is up over the panel (App.tsx): the panel keeps its full height for it, as for the Launcher's own. */
  asking?: boolean;
  /** A touch screen: each row has a button to its actions, and a long press opens them too. */
  touch?: boolean;
  /** Too narrow for a detail pane beside the list (a remote page on a phone): ⌘I previews the row as a level, as in the compact panel. */
  narrow?: boolean;
  /** How many layers sit over the bottom level (levels pushed, plus the actions or a confirm open): a browser page keeps a history entry per layer. */
  onLayers?: (layers: number) => void;
  /** What the phone app can do with a row that has a link (phone-pins.ts): actions of its own, and one picked. */
  pins?: { actions: Action[]; run: (item: Item, action: string, link: string) => void };
  /** Beside a list that shows no detail of its own (an unfolded phone, RemoteShell). */
  dock?: ReactNode;
};

const haystack = (i: Item) => [i.name, i.subtitle, ...(i.keywords ?? [])].filter(Boolean).join(" ");

/** fzf positions are UTF-16 offsets into the haystack; map them back onto name and subtitle as grapheme positions, the unit the core reports. */
function splitMatch(item: Item, positions: Set<number>): Match {
  const name = new Set<number>(), subtitle = new Set<number>();
  const subStart = item.name.length + 1;
  for (const p of positions) {
    if (p < item.name.length) name.add(p);
    else if (item.subtitle && p >= subStart && p < subStart + item.subtitle.length) subtitle.add(p - subStart);
  }
  return { name: graphemePositions(item.name, name), subtitle: graphemePositions(item.subtitle ?? "", subtitle) };
}

/**
 * In-webview fzf over `items`, shaped like the core's `sources`/`search`
 * pair. Fixture rows carry a bare palette name, so that is the key. A
 * palette with a few sections gets them as `filters` (All first), so the
 * dropdown and Tab work in the gallery; a lazy item (`lazyDetail`) is one
 * the gallery answers itself.
 */
function useLocalSearch(items: Item[] = []) {
  const sources = useMemo<SourceInfo[]>(() => {
    const counts = new Map<string, number>(), sections = new Map<string, Set<string>>();
    for (const i of items) {
      counts.set(i.palette!, (counts.get(i.palette!) ?? 0) + 1);
      if (i.section) (sections.get(i.palette!) ?? sections.set(i.palette!, new Set()).get(i.palette!)!).add(i.section);
    }
    return [...counts].map(([palette, count]) => {
      const secs = [...(sections.get(palette) ?? [])];
      const filters = secs.length >= 2 && secs.length <= 8 ? [{ id: "all", title: "All" }, ...secs.map((s) => ({ id: s, title: s }))] : undefined;
      const lazy = items.some((i) => i.palette === palette && i.lazyDetail) ? "lazy" as const : undefined;
      return { extension: "", palette, title: paletteTitle(palette), live: false, input: false, view: gridFixtures.has(palette) ? "grid" as const : undefined, filters, detail: lazy, count, stale: false };
    });
  }, [items]);
  const fzf = useMemo(() => new Fzf(items, { selector: haystack, limit: LIMIT }), [items]);
  const search = useCallback(async (q: string, scope?: SourceInfo, ctx?: Ctx): Promise<Hit[]> => {
    const section = ctx?.filter && ctx.filter !== "all" ? ctx.filter : undefined;
    const inScope = (i: Item) => (!scope || i.palette === scope.palette) && (!section || i.section === section);
    if (!q) return items.filter(inScope).slice(0, LIMIT).map((item) => ({ item }));
    return fzf.find(q).filter((r) => inScope(r.item)).map((r) => ({ item: r.item, match: splitMatch(r.item, r.positions) }));
  }, [items, fzf]);
  return { sources, search };
}

export const Launcher = forwardRef<LauncherHandle, LauncherProps>(function Launcher(props, ref) {
  const { pins, version = 0, onPick, onHide, onSettings, onRefresh, onWelcome, onLink, onForget, onPickReply, onCompact, onPanelMode, onPanelFit, onHoldDrawn, ordinals = false, mark, onOpened } = props;
  const prefs = props.prefs ?? DEFAULT_PREFS;
  /** Compact: no detail pane (cmd+i is inert), the footer's primary hint sits in the search row instead. */
  const compact = prefs.compact;
  const paneless = compact || !!props.narrow;
  const local = useLocalSearch(props.items);
  const sources = props.sources ?? local.sources;
  const search = props.search ?? local.search;
  const nav = useNavStack<Level>(props.start ?? { kind: "root" });
  const { view, query } = nav;
  /** The drilled-in palette's own filter; undefined is its first. */
  const [paletteFilter, setPaletteFilter] = useState<string | undefined>(undefined);
  const [showDetail, setShowDetail] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [confirming, setConfirming] = useState<Action | null>(null);
  const [toast, setToast] = useState<ToastSpec | null>(null);
  const [found, setFound] = useState<Hit[]>([]);
  /** An input palette's host is still answering the latest query: the search row's loading sweep says the rows below are the last query's. */
  const [asking, setAsking] = useState(false);
  /** The switcher holds this level (`open` with `hold`): the rows stay flat, the cursor follows its row by id, Escape hides, `switch` steps and commits. */
  const [hold, setHold] = useState(false);
  /** Bumped by a hold's open, so the level's rows are searched afresh even where nothing else changed. */
  const [searchSeq, setSearchSeq] = useState(0);
  /** The marked rows (`selection.ts`): one palette's ids, kept across queries, dropped on a level change and after the pick that used them. */
  const [sel, setSel] = useState<Selection | null>(null);
  /** The root's inline and fallback rows for `key` (the query they answer), and the late fallback rows once they came; stale for any other query. */
  const [extra, setExtra] = useState<{ key: string; inline: Hit[]; fallback: Hit[]; late: Hit[] }>({ key: "", inline: [], fallback: [], late: [] });
  /** The index's hits as the root's sections effect reads them when its answer lands (a state it does not re-run on). */
  const foundRef = useRef<Hit[]>([]);
  foundRef.current = found;
  /** The empty root's suggestions, asked on every show and whenever the query empties. */
  const [suggested, setSuggested] = useState<Hit[]>([]);
  const [suggestSeq, setSuggestSeq] = useState(0);
  /** The file dialog in front, asked with the suggestions; the root's "Dialog" hint while one is up (and Files is loaded). */
  const [dialogUp, setDialogUp] = useState<DialogInfo | null>(null);
  /** The search history as last fetched (null until asked, once per show), and where Up has walked to in it (-1: not walking). */
  const hist = useRef<string[] | null>(null);
  const [histIdx, setHistIdx] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  /** The search box takes focus on its own only where typing comes first; on a phone it would raise the keyboard unasked. */
  const focusInput = (o?: FocusOptions) => { if (typesFirst()) input.current?.focus(o); };
  const list = useRef<ListHandle>(null);
  const show = useRef<HTMLDivElement>(null);
  const viewEl = useRef<HTMLDivElement>(null);
  /** The level's surface page while it is mounted (Surface.tsx attaches it): where its actions, posts and the focus go. */
  const surfaceRef = useRef<SurfaceHandle | null>(null);
  const formEl = useRef<HTMLDivElement>(null);
  const submitKey = useSubmitKey(formEl);
  const keyAt = useRef(0);
  const seq = useRef(0);
  const formSeq = useRef(0);
  /** A pick from a view or form level in flight: the reply is coming. A form drops further keys (a second Enter); a view queues them (`queue`). */
  const [busy, setBusy] = useState(false);
  /** Keys pressed in a view level while a pick was in flight, oldest first; drained one per reply against the new tree, dropped when the level changes. */
  const queue = useRef<ViewCommand[]>([]);
  /** The level as of the last render, for a reply that lands after the user moved on. */
  const level = useRef(view);
  level.current = view;

  const byKey = useMemo(() => new Map(sources.map((s) => [sourceKey(s), s])), [sources]);
  const titleOf = (key: string) => byKey.get(key)?.title ?? barOf(key)?.bar ?? key;
  const scopeKey = view.kind === "palette" || view.kind === "view" || view.kind === "form" ? view.palette : null;
  const isMenu = view.kind === "menu";
  /** `pal pick`'s picker (a menu level with `pick`). */
  const picker = view.kind === "menu" ? view.pick : undefined;
  const menuFzf = useMemo(() => (view.kind === "menu" ? new Fzf(view.rows, { selector: haystack, limit: LIMIT }) : undefined), [view]);
  const scope = scopeKey ? byKey.get(scopeKey) : undefined;
  /** A level whose rows are gathered rather than typed for (`Palette.multi`, `pal pick --multi`): Tab marks and steps, and a bare `x` too while nothing is typed. */
  const multiLevel = (view.kind === "palette" && !!scope?.multi) || !!picker?.multi;
  // The palette and welcome rows are not items to count, and an input palette has none to filter by.
  const filterable = sources.filter((s) => { const k = sourceKey(s); return k !== PALETTES && k !== WELCOME && !s.input; });
  // Loaded extensions (fixture rows carry a bare palette name, which stands in): the empty state hints at installing more when few.
  const extensions = new Set(filterable.map((s) => s.extension || s.palette)).size;
  // A listing is pending for what is showing: restored rows awaiting the host, or a refresh running.
  const updating = scope ? scope.stale : filterable.some((s) => s.stale);
  const isView = view.kind === "view", isForm = view.kind === "form";
  const spec = view.kind === "view" ? view.spec : undefined;
  /** The view's text field (`View.input`): while set, the search row is a field and bare keys type into it. */
  const viewInput = spec?.input;
  const form = view.kind === "form" ? view : undefined;
  // A menu level's rows are its own: nothing is loading or updating there.
  const loading = isView ? !spec || busy : isForm || isMenu ? busy : view.kind === "missing" ? view.phase === "busy" || view.phase === "ready" : sources.length === 0 || updating || asking;
  const total = scope ? scope.count : filterable.reduce((n, s) => n + s.count, 0);
  const args = view.kind === "palette" || view.kind === "view" || view.kind === "form" ? view.args : undefined;
  const scopeFilter = view.kind === "palette" && scope?.filters?.length ? paletteFilter ?? scope.filters[0].id : undefined;
  const ctx = useMemo<Ctx | undefined>(() => (scopeFilter !== undefined || args !== undefined ? { filter: scopeFilter, args } : undefined), [scopeFilter, args]);
  /** A game surface's level (docs/design/game-surface.md): its actions go to the page, and the keys and the focus are the page's. */
  /** The view as this screen draws it: a touch screen's own tree when the extension gave one (`View.touch`). */
  const touchView = props.touch ? spec?.touch : undefined;
  const tree = touchView?.tree ?? spec?.tree;
  const surfaceView = isView && hasSurface(tree);
  const bridge = props.surface;
  const viewPalette = view.kind === "view" ? view.palette : undefined;
  /** A view level's markable rows (`NodeBase.mark`), in the tree's order: what cmd/shift clicks and shifted arrows mark there, as a list's rows. */
  const viewRows = useMemo(() => (viewPalette !== undefined ? viewMarks(spec?.tree, viewPalette) : []), [spec?.tree, viewPalette]);
  /** The game's panel (`onPanelMode`): its remembered mode on entering the level, normal on leaving it. A hide keeps it; the shell puts it back to normal on a show that starts over. */
  const [panelMode, setPanelMode] = useState<PanelMode>("normal");
  const gamePalette = surfaceView ? viewPalette : undefined;
  useEffect(() => {
    if (!onPanelMode) return;
    let live = true;
    onPanelMode(gamePalette).then((m) => { if (live) setPanelMode(m); }, () => {});
    return () => { live = false; };
  }, [gamePalette]);
  /** A toggle: the mode, or back to normal when it is already on; remembered for this game. */
  const togglePanel = (m: PanelMode) => {
    if (!gamePalette || !onPanelMode) return;
    const next = panelMode === m ? "normal" : m;
    setPanelMode(next);
    onPanelMode(gamePalette, next).catch(() => {});
  };
  const surfaceHost = useMemo<SurfaceHost | null>(() => {
    const s = viewPalette !== undefined ? byKey.get(viewPalette) : undefined;
    if (!s || !bridge) return null;
    const at = { extension: s.extension, palette: s.palette, ...(args !== undefined && { args }) };
    return {
      url: (src) => bridge.url(s.extension, src),
      call: (method, params) => bridge.call(at, method, params),
      // `pal.title`: the level's title line, the view's own again for "".
      title: (text) => { const top = level.current; if (top.kind === "view" && top.spec) nav.replace({ ...top, spec: { ...top.spec, title: text || undefined } }); },
      attach: (h) => { surfaceRef.current = h; },
    };
  }, [viewPalette, byKey, args, bridge]);

  // Replies can land out of order (a slow one behind a fast one): only the
  // latest request's answer is shown. A show, view or form level has nothing
  // to list; a menu level's rows are its own, filtered here. A level the
  // host lists (an input palette, a push with args) is asked per keystroke
  // and not again on `version`: its rows are not in the index, and a show
  // lands one index event per palette for seconds, each of which would be
  // another host call for the same query (tela's search waits 250 ms after
  // the last call, so a storm of them kept it from ever answering).
  const indexVersion = scope?.input || ctx?.args !== undefined ? 0 : version;
  useEffect(() => {
    const n = ++seq.current;
    if (view.kind === "show" || view.kind === "view" || view.kind === "form" || view.kind === "menu" || view.kind === "missing") { setAsking(false); return setFound([]); }
    setAsking(!!scope?.input);
    const done = () => { if (n === seq.current) setAsking(false); };
    const show = (h: Hit[]) => { if (n === seq.current) setFound(h); };
    search(query, scope, ctx, show).then(show).then(done, done);
  }, [search, query, scopeKey, view.kind, ctx, indexVersion, searchSeq]);
  // The root's inline and fallback sections: asked `ROOT_DEBOUNCE` after the
  // last keystroke, the local hits already painted; the next keystroke
  // cancels a pending ask and a late reply is dropped by its key. Both
  // requests go out together: the fallback rows only show when nothing
  // else came (`rootHits`), so waiting for the inline answer would only
  // delay them. The late fallback rows are asked once that section shows,
  // so a query the index or an inline palette answered never reaches them
  // (web suggestions send it off the machine), and they join it in place.
  useEffect(() => {
    if (view.kind !== "root" || !query.trim() || (!props.inline && !props.fallback)) return;
    let live = true;
    const key = query;
    const t = setTimeout(() => {
      Promise.all([props.inline ? props.inline(key) : Promise.resolve([]), props.fallback ? props.fallback(key) : Promise.resolve([])]).then(
        ([inline, fallback]) => {
          if (!live) return;
          setExtra({ key, inline, fallback, late: [] });
          if (!props.lateFallback || !fallback.length || (!prefs.fallbacksAlways && (inline.length || foundRef.current.length))) return;
          props.lateFallback(key).then((late) => { if (live && late.length) setExtra((e) => (e.key === key ? { ...e, late } : e)); }, () => {});
        },
        () => {},
      );
    }, ROOT_DEBOUNCE);
    return () => { live = false; clearTimeout(t); };
  }, [query, view.kind, version]);
  // Inside a listing palette, a query that finds nothing: the root's fallback rows for it (search the web, the files, ask), shown in place of the bare empty state. Asked as the root's are, once the typing settles; an input palette answers its own empty query.
  useEffect(() => {
    if (view.kind !== "palette" || scope?.input || !query.trim() || !props.fallback) return;
    let live = true;
    const key = query;
    const t = setTimeout(() => { props.fallback!(key).then((fallback) => { if (live) setExtra({ key, inline: [], fallback, late: [] }); }, () => {}); }, ROOT_DEBOUNCE);
    return () => { live = false; clearTimeout(t); };
  }, [query, view.kind, scope?.input]);
  // The empty root's suggestions: on every show and after every pick (`suggestSeq`: a Hide, a timer paused, a colour copied change them) and when the query empties. Not on every index event: those come with every listing while the panel sits hidden, and each ask runs every suggesting palette.
  useEffect(() => {
    if (view.kind !== "root" || query || (!props.suggest && !props.dialog)) return;
    let live = true;
    props.suggest?.(prefs.now).then((h) => { if (live) setSuggested(h); }, () => {});
    props.dialog?.().then((d) => { if (live) setDialogUp(d); }, () => {});
    return () => { live = false; };
  }, [view.kind, query, suggestSeq, prefs.now]);
  // A menu level's rows are known up front: no request, filtered as typed.
  const menuHits = useMemo<Hit[]>(() => (view.kind !== "menu" ? [] : query && menuFzf ? menuFzf.find(query).map((r) => ({ item: r.item, match: splitMatch(r.item, r.positions) })) : view.rows.map((item) => ({ item }))), [view, query, menuFzf]);

  // A view level pushed without its tree asks for it; the answer lands in
  // the level (replaced in place), a failure is a toast and the level pops.
  useEffect(() => {
    if (view.kind !== "view" || view.spec || !scope) return;
    let live = true;
    const ask = props.view ? props.view(scope, ctx) : Promise.reject(new Error("no view source"));
    ask.then(
      (s) => { if (live) nav.replace({ ...view, spec: s }); },
      (e) => { if (!live) return; setToast({ style: "failure", title: "Could not open", message: String(e) }); nav.pop(); },
    );
    return () => { live = false; };
  }, [view, scope, ctx]);

  // Leaving a view or form level, the search input comes back and takes the keys again (a form's first field takes them meanwhile).
  useEffect(() => { if (view.kind !== "view" && view.kind !== "form") focusInput({ preventScroll: true }); }, [view.kind]);

  // A view's text field: the tree's `input.value` becomes the query when the
  // field opens and whenever a later tree changes it (the same value again
  // leaves what was typed alone), the field takes focus with the caret at
  // the end; the field closing clears the query and hands focus back to
  // the view's document, so Escape then leaves the level as before.
  const inputOpen = !!viewInput, inputValue = viewInput?.value;
  const lastInput = useRef<string | undefined>(undefined);
  const caretToEnd = useRef(false);
  const levelKey = view.kind === "view" ? `${nav.depth}:${view.palette}` : null;
  useEffect(() => {
    if (!inputOpen) {
      if (lastInput.current !== undefined) { lastInput.current = undefined; nav.setQuery(""); viewEl.current?.focus({ preventScroll: true }); }
      return;
    }
    if (lastInput.current !== (inputValue ?? "")) { lastInput.current = inputValue ?? ""; nav.setQuery(inputValue ?? ""); caretToEnd.current = true; }
    input.current?.focus({ preventScroll: true });
  }, [inputOpen, inputValue, levelKey]);
  useLayoutEffect(() => {
    if (!caretToEnd.current) return;
    caretToEnd.current = false;
    const el = input.current;
    if (el) el.setSelectionRange(el.value.length, el.value.length);
  }, [query]);

  // The pull half of a live view: while a view level with its tree is on
  // top and its palette says `refresh`, the tree is asked again on that
  // cadence and replaces the level's in place (the query kept, so the
  // text field is untouched); a tick while a pick is in flight is skipped
  // (the reply brings a newer tree), a reply for a level that is gone is
  // dropped. `on` triggers (`trigger` in the handle) re-ask the same way.
  const reask = useCallback((why: string) => {
    const top = level.current;
    if (top.kind !== "view" || !top.spec || !props.view) return;
    const s = byKey.get(top.palette);
    if (!s) return;
    const t0 = performance.now();
    props.view(s, ctx).then(
      (spec) => { mark?.(`view ${top.palette} ${why} ms`, performance.now() - t0); if (level.current === top || (level.current.kind === "view" && level.current.palette === top.palette)) nav.replace({ ...(level.current as Extract<Level, { kind: "view" }>), spec }); },
      () => {},
    );
  }, [byKey, ctx, mark]);
  const refreshEvery = view.kind === "view" && view.spec ? scope?.refresh : undefined;
  const onScreen = usePageVisible();
  const wasOnScreen = useRef(onScreen);
  useEffect(() => {
    const back = onScreen && !wasOnScreen.current;
    wasOnScreen.current = onScreen;
    if (!refreshEvery || !(refreshEvery > 0) || !onScreen) return;
    if (back && !busy) reask("refresh");
    const t = setInterval(() => { if (!busy) reask("refresh"); }, refreshEvery * 1000);
    return () => clearInterval(t);
  }, [refreshEvery, levelKey, busy, reask, onScreen]);
  // What the shell is told is on top: a view level with its tree, by its source (or the bar item whose `{ view }` it is).
  const open = useMemo<ViewOpen | null>(() => {
    if (view.kind !== "view" || !view.spec) return null;
    const id = view.spec.id ?? VIEW_ID;
    const s = byKey.get(view.palette);
    if (s) return { extension: s.extension, palette: s.palette, id };
    const b = barOf(view.palette);
    return b ? { ...b, id } : null;
  }, [view, byKey]);
  const openKey = open ? `${open.extension}/${open.palette ?? `bar:${open.bar}`}/${open.id}` : null;
  const onViewOpen = props.onViewOpen;
  /** Bumped by `start`: the popover opening on an item forgets what the page reported (views.rs), so the same level again must be reported again. */
  const [reportSeq, setReportSeq] = useState(0);
  useEffect(() => { onViewOpen?.(open); }, [openKey, reportSeq, onViewOpen]);
  useEffect(() => () => onViewOpen?.(null), [onViewOpen]);


  // At the root, palettes are the sections; inside one, the palette's own sections are, except under the switcher's hold (a flat list in the index's order, no headers, so row 2 is the previous window).
  const hits = useMemo(() => {
    if (view.kind === "menu") return groupBySection(menuHits);
    if (view.kind === "palette" && !found.length && !scope?.input && extra.key === query && query.trim() && extra.fallback.length) {
      // Nothing in the palette: the fallback rows, under a header that says so.
      const section = `Nothing in ${scope?.title ?? "here"} matches “${query.trim()}”. Try`;
      return extra.fallback.map((h) => ({ ...h, item: { ...h.item, section, group: undefined } }));
    }
    if (view.kind !== "root") return hold ? found.map((h) => (h.item.section ? { ...h, item: { ...h.item, section: undefined } } : h)) : groupBySection(found);
    const fresh = extra.key === query && !!query.trim();
    const dialogTo = dialogUp ? sources.find((s) => s.dialog) : undefined;
    const now = query ? [] : [...(dialogUp && dialogTo ? [dialogHit(dialogUp, dialogTo)] : []), ...suggested];
    return groupBySection(rootHits(query.trim(), found, fresh ? extra.inline : [], fresh ? withLate(extra.fallback, extra.late) : [], now, prefs.fallbacksAlways, titleOf, prefs.fallbacksLead));
  }, [found, extra, suggested, dialogUp, query, menuHits, view.kind, byKey, prefs.fallbacksAlways, prefs.fallbacksLead, hold, scope]);

  const cur = useCursor(hits.length);
  // Under a hold the cursor is Cmd+Tab's: row 2 (plus the presses the
  // chord took before the show, `steps`, wrapping) once the level's rows
  // are in, then an index (row 1 plus the steps), which a relist
  // (`pal://index` with the fresh MRU order) keeps, since the stale rows
  // on screen at the begin are the last show's and their row 2 is not the
  // previous window. A typed filter is the one change that follows the
  // row by id (`followCursor`; row 0 when the row left the filter). The
  // rows the hold began over are the level before: seen, never placed on
  // (`answered` once the level's own search has replied, even with nothing;
  // `at` is where the cursor was put). A `commit` that came before that
  // reply waits in `commit` and runs from the effect below.
  const holdRows = useRef<{ found: Hit[]; id?: string; placed: boolean; answered: boolean; steps: number; at: number; commit: boolean; drawn?: boolean } | null>(null);
  useEffect(() => {
    if (!hold) return;
    const t = holdRows.current;
    if (t && t.found === found) { if (t.placed) t.id = hits[cur.cursor]?.item.id; return; }
    const placed = t?.placed ?? false, steps = t?.steps ?? 0;
    const idx = !placed ? (hits.length ? (((1 + steps) % hits.length) + hits.length) % hits.length : 0) : query ? followCursor(hits, t?.id, 0) : Math.min(cur.cursor, Math.max(0, hits.length - 1));
    if (idx !== cur.cursor) cur.set(idx);
    holdRows.current = { found, id: hits[idx]?.item.id, placed: placed || hits.length > 0, answered: true, steps, at: idx, commit: t?.commit ?? false, drawn: t?.drawn };
  }, [hold, found, hits, cur.cursor, query]);
  // A streamed palette's rows change under one query (`ctx.partial`, then the answer): the cursor stays on its row by id, not on an index that another row may take.
  const onRow = useRef<{ query: string; id?: string }>({ query });
  useEffect(() => {
    const was = onRow.current;
    if (!hold && view.kind === "palette" && was.query === query && was.id !== undefined && hits[cur.cursor]?.item.id !== was.id) {
      const i = followCursor(hits, was.id, cur.cursor);
      if (i !== cur.cursor) cur.set(i);
    }
  }, [found]);
  // After the follow above: what the next change of rows is compared against.
  useEffect(() => { onRow.current = { query, id: hits[cur.cursor]?.item.id }; });
  const current: Item | undefined = hits[cur.cursor]?.item;
  /** A list level: rows to mark and pick (the root, a palette, a menu). */
  const isList = view.kind === "root" || view.kind === "palette" || view.kind === "menu";
  /** The marked row a multi pick is addressed to and whose actions' order and titles the selection offers: the cursor's when it is marked, else the first marked (on screen or filtered off it). */
  const anchor = useMemo<Item | undefined>(() => anchorOf(sel, current), [sel, current]);
  const marked = useCallback((item: Item) => isMarked(sel, item), [sel]);
  // A palette that asks for it opens with the pane; leaving resets. cmd+i still toggles.
  useEffect(() => setShowDetail(!paneless && view.kind === "palette" && !!byKey.get(view.palette)?.showDetail), [view, paneless]);
  const isGrid = view.kind === "palette" && scope?.view === "grid";
  const columns = scope?.columns ?? GRID_COLUMNS;

  // A lazy item under the cursor with the pane open: ask once the cursor has
  // rested, keep the answer for the level, and show the skeleton only when
  // the answer is slow. An answer for an item the cursor has left is dropped.
  const lazyKey = showDetail && current?.lazyDetail && props.detail ? `${current.palette}/${current.id}` : undefined;
  const lazyCache = useRef(new Map<string, DetailSpec>());
  const [lazy, setLazy] = useState<{ key: string; detail?: DetailSpec; slow?: boolean } | null>(null);
  useEffect(() => { lazyCache.current.clear(); }, [version, view]);
  useEffect(() => {
    if (!lazyKey || !current) return setLazy(null);
    const cached = lazyCache.current.get(lazyKey);
    if (cached) return setLazy({ key: lazyKey, detail: cached });
    setLazy({ key: lazyKey });
    let live = true;
    const item = current, c = ctx;
    const ask = setTimeout(() => {
      const slow = setTimeout(() => { if (live) setLazy({ key: lazyKey, slow: true }); }, DETAIL_SKELETON_AFTER);
      props.detail!(item, c).then(
        (d) => { clearTimeout(slow); if (!live) return; lazyCache.current.set(lazyKey, d); setLazy({ key: lazyKey, detail: d }); },
        () => { clearTimeout(slow); if (live) setLazy({ key: lazyKey, detail: item.detail ?? {} }); },
      );
    }, DETAIL_DEBOUNCE);
    return () => { live = false; clearTimeout(ask); };
  }, [lazyKey]);
  const lazyNow = lazy && lazy.key === lazyKey ? lazy : null;
  const paneDetail = current && (lazyNow?.detail ?? current.detail);
  const paneLoading = !!lazyNow && !lazyNow.detail && !!lazyNow.slow;

  /** A row with something to read: its own detail, or a lazy one the palette answers. */
  const previewable = (item: Item) => !!item.source && (!!item.detail || (!!item.lazyDetail && !!props.detail));
  /**
   * The compact panel's ⌘I, where no pane fits: the row's detail as a level
   * of its own, its actions still there (Enter the first), Escape back.
   * The lazy rest follows into the same level.
   */
  const preview = (item: Item): boolean | void => {
    if (!previewable(item)) return false;
    const lv: Level = { kind: "show", detail: item.detail ?? {}, title: item.name, palette: item.palette, from: item, ctx, actions: item.actions ?? [OPEN], ...(!item.actions && { bare: true as const }), loading: !!item.lazyDetail && !!props.detail };
    push(lv);
    if (!lv.loading) return;
    const done = (d?: DetailSpec) => nav.patch((v) => (v === lv ? { ...lv, detail: d ?? lv.detail, loading: false } : v));
    props.detail!(item, ctx).then(done, () => done());
  };

  // Fires on the paint after a reply: keystroke to painted list, invoke
  // included. The first list painted at all is the startup mark (the core
  // logs it against its own start).
  const painted = useRef(false);
  useLayoutEffect(() => {
    if (!painted.current && hits.length) {
      painted.current = true;
      requestAnimationFrame(() => mark?.(`first paint (${hits.length})`, performance.now()));
    }
    if (!keyAt.current) return;
    const t = keyAt.current;
    keyAt.current = 0;
    requestAnimationFrame(() => mark?.(`key->paint "${query}" (${hits.length}) ms`, performance.now() - t));
  }, [hits, mark]);

  useEffect(() => {
    if (!toast || toast.style === "animated") return;
    const id = setTimeout(() => setToast(null), 2000);
    return () => clearTimeout(id);
  }, [toast]);

  /** Keys back where they belong after an overlay: a surface's page when the level has one, else the search box. */
  const focus = () => (surfaceRef.current ? surfaceRef.current.focus() : focusInput());

  /**
   * Typed arguments (`Item.args`): while the cursor rests on a row that
   * has them, the search row draws a field per argument after the query;
   * Tab moves into them, Enter runs the row as it always does, with what
   * was typed as `ctx.values` (a `required` one left empty marks the
   * field and runs nothing). Which actions take them: those marked
   * `args`, else the primary; the rest run bare, so an Open never waits
   * on a Send's text.
   */
  const argRow = (view.kind === "root" || view.kind === "palette") && !sel && current?.args?.length ? current : undefined;
  const [argValues, setArgValues] = useState<Record<string, string>>({});
  const [argInvalid, setArgInvalid] = useState<Set<string>>(() => new Set());
  const argFirst = useRef<HTMLInputElement | HTMLSelectElement | null>(null);
  const argKey = argRow ? `${argRow.palette}\0${argRow.id}` : "";
  useEffect(() => {
    setArgValues(Object.fromEntries((argRow?.args ?? []).map((g) => [g.id, g.default ?? (g.kind === "select" ? g.options?.[0]?.id ?? "" : "")])));
    setArgInvalid(new Set());
  }, [argKey]);
  const setArg = (id: string, v: string) => { setArgValues((s) => ({ ...s, [id]: v })); if (argInvalid.has(id)) setArgInvalid((s) => { const n = new Set(s); n.delete(id); return n; }); };
  const focusArg = (id: string) => { const el = argFirst.current?.closest(".pal-args")?.querySelector<HTMLElement>(`[name="${CSS.escape(id)}"]`); el?.focus({ preventScroll: true }); };
  const takesArgs = (item: Item, a: Action) => !!item.args?.length && (a.args || (!item.actions?.some((x) => x.args) && (!item.actions || item.actions[0]?.id === a.id)));
  const push = (v: Level) => { nav.push(v); cur.reset(); setPaletteFilter(undefined); setSel(null); setHold(false); };
  const pop = () => { nav.pop(); cur.reset(); setPaletteFilter(undefined); setSel(null); setHold(false); };
  /** Mark or unmark the row at `i` (cmd+click, `x`); a row that cannot be marked is left alone. */
  const toggleAt = (i: number) => { const item = hits[i]?.item; if (item && markable(item)) { cur.set(i); setSel((s) => toggle(s, item)); } };
  /** Mark every row from the anchor (the row last toggled, else the cursor's) to the row at `i` (shift+click). */
  const rangeAt = (i: number) => { if (!hits[i]) return; const from = cur.cursor; cur.set(i); setSel((s) => markRange(s, hits.map((h) => h.item), from, i)); };
  /** A cmd or shift click on a view's row (`NodeBase.mark`): toggle it, or mark the range to it from the anchor (else the view's cursor). */
  const markView = (id: string, how: "toggle" | "range") => {
    const i = viewRows.findIndex((r) => r.id === id);
    if (i < 0) return;
    if (how === "toggle") return setSel((s) => toggle(s, viewRows[i]!));
    const c = viewRows.findIndex((r) => r.id === viewCursor(spec?.tree));
    setSel((s) => markRange(s, viewRows, c >= 0 ? c : i, i));
  };
  /** Into a palette: a view palette opens as a view level (its tree asked for), any other as a list; `q` is typed into it on arrival, `title` is the crumb when the push named one. */
  // An extension that is not loaded gets its card instead of an empty level (`missing`); a palette entered is counted by its key (`onOpened`).
  const enter = useCallback((palette: string, args?: unknown, q?: string, title?: string, placeholder?: string) => {
    const gone = props.missing ? missingExtension(palette, sources) : undefined;
    if (gone) return push({ kind: "missing", extension: gone, palette, args, query: q, title, from: "store", phase: "idle" });
    const s = byKey.get(palette);
    if (s?.extension) onOpened?.(palette);
    push(s?.view === "view" ? { kind: "view", palette, args, title } : { kind: "palette", palette, args, title, placeholder });
    if (q) nav.setQuery(q);
  }, [byKey, sources, onOpened, props.missing]);
  // The card asks the store what it knows once; a failed ask reads as known to no registry.
  const missingKey = view.kind === "missing" && !view.info ? view.extension : undefined;
  useEffect(() => {
    if (!missingKey || !props.missing) return;
    let live = true;
    // Installed already (a pick that installed it, then pushed before the index listed it): the card waits for the index, as after its own install.
    const fill = (info: MissingInfo) => { if (live) nav.patch((v) => (v.kind === "missing" && v.extension === missingKey && !v.info ? { ...v, info, ...(info.state === "installed" && { phase: "ready" as const }) } : v)); };
    props.missing(missingKey).then(fill, () => fill({ title: missingKey, state: "unknown" }));
    return () => { live = false; };
  }, [missingKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Installed: the card gives way to the palette it was for (the extension's first when a link named none) as soon as the index lists it; the store's install resolves after the host loaded it, the index follows a beat later.
  useEffect(() => {
    if (view.kind !== "missing" || view.phase !== "ready") return;
    // An extension's palettes land in the index together.
    const own = sources.filter((s) => s.extension === view.extension);
    if (!own.length) return;
    const s = own.find((x) => sourceKey(x) === view.palette) ?? own[0];
    const key = sourceKey(s);
    onOpened?.(key);
    nav.replace(s.view === "view" ? { kind: "view", palette: key, args: view.args, title: view.title } : { kind: "palette", palette: key, args: view.args, title: view.title });
    if (view.query) nav.setQuery(view.query);
  }, [view, byKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A link to a missing extension (the core's DEEPLINK): the root under the card, so Escape lands there. */
  const missingFromLink = (extension: string, palette?: string, info?: MissingInfo) => { reset(); push({ kind: "missing", extension, palette, info, from: "deeplink", phase: "idle" }); };
  /** The card's Enter: install (or turn on), then the palette it was for, once its source is in (the effect below). */
  const installMissing = () => {
    const top = level.current;
    if (top.kind !== "missing" || !top.info || top.phase === "busy" || !props.onInstallMissing) return;
    nav.replace({ ...top, phase: "busy", error: undefined });
    props.onInstallMissing(top.extension, top.info, top.from).then(
      () => nav.patch((v) => (v.kind === "missing" && v.extension === top.extension && v.phase === "busy" ? { ...v, phase: "ready" } : v)),
      (e) => nav.patch((v) => (v.kind === "missing" && v.extension === top.extension && v.phase === "busy" ? { ...v, phase: "error", error: String(e) } : v)),
    );
  };
  /**
   * The search box changed. At the root, with `prefs.aliasSpace`, a word
   * and a space typed forward (never a deletion) jump into the palette the
   * word names (`aliasTarget`), the crumb pushed as for Enter on its row;
   * whatever follows the space is the palette's query. Typing also ends a
   * walk through the history (`histIdx`).
   */
  const setQuery = (q: string) => {
    keyAt.current = performance.now();
    setHistIdx(-1);
    if (view.kind === "root" && prefs.aliasSpace && q.length > query.length && !query.includes(" ")) {
      const m = /^(\S+) (.*)$/.exec(q);
      const target = m && aliasTarget(sources, m[1]);
      if (target) { enter(sourceKey(target), undefined, m[2]); return; }
    }
    nav.setQuery(q);
    // Under a hold the cursor follows its row once the filtered rows arrive (the effect above); elsewhere it goes back to the top.
    if (!hold) cur.reset();
  };
  /** Tab on a row that completes: its text in the box as if typed there, the level listing again (no jump into a palette: the text is the row's, not a word typed forward). */
  const completeTo = (q: string) => { keyAt.current = performance.now(); setHistIdx(-1); nav.setQuery(q); if (!hold) cur.reset(); };
  const closeActions = () => { setActionsOpen(false); setHeldTitle(undefined); focus(); };
  const closeConfirm = () => { setConfirming(null); focus(); };
  const shown = useCallback(() => { setSuggestSeq((n) => n + 1); hist.current = null; setHold(false); }, []);
  const reset = useCallback(() => { nav.reset(); cur.reset(); setPaletteFilter(undefined); setSel(null); setActionsOpen(false); setConfirming(null); setToast(null); setBusy(false); setHistIdx(-1); shown(); focusInput(); }, [nav.reset, cur.reset, shown]);
  const openPalette = (palette: string, opts?: { hold?: boolean; steps?: number }) => {
    reset();
    enter(palette);
    if (!opts?.hold) return;
    // After the push's `setHold(false)` in the same batch. The rows on screen are the level before: seen, not followed.
    setHold(true);
    setSearchSeq((n) => n + 1);
    holdRows.current = { found, placed: false, answered: false, steps: opts.steps ?? 0, at: 0, commit: false };
  };
  /** `pal://switch` while a hold is on; nothing once the level left the hold (the shell forgets its side on any hide). A commit before the level's rows landed (the chord let go right after the show) is kept for them. */
  const switchTo = (cmd: { step?: number; commit?: boolean }) => {
    if (!hold) return;
    if (cmd.step && hits.length) cur.set((cur.cursor + cmd.step + hits.length) % hits.length);
    if (!cmd.commit) return;
    const t = holdRows.current;
    if (t && !t.answered) { t.commit = true; return; }
    if (current && listed[0]) run(listed[0]); else onHide();
  };
  useEffect(() => {
    const t = holdRows.current;
    if (!hold || !t?.answered || t.drawn || (hits.length > 0 && cur.cursor !== t.at)) return;
    t.drawn = true;
    requestAnimationFrame(() => onHoldDrawn?.());
  });
  // The kept commit: once the level's search answered and the cursor sits where the hold put it (the `cur.set` above has rendered).
  useEffect(() => {
    const t = holdRows.current;
    if (!hold || !t?.commit || !t.answered || (hits.length > 0 && cur.cursor !== t.at)) return;
    t.commit = false;
    if (current && listed[0]) run(listed[0]); else onHide();
  });
  // A source gone from under an open level (an instance removed, a palette
  // switched off, an extension deleted: the core drops the source and emits
  // `pal://index`): the level's rows would sit on nothing, so it pops to
  // the root with a toast. Only a source that was known goes: a view level
  // on a bar item's key never was, and an empty list at startup says nothing.
  const known = useRef(new Map<string, string>());
  useEffect(() => {
    const was = known.current;
    known.current = new Map(sources.map((s) => [sourceKey(s), s.title]));
    if (!was.size || !known.current.size) return;
    const gone = nav.stack.map((l) => l.view).find((v): v is Extract<Level, { kind: "palette" | "view" | "form" }> => (v.kind === "palette" || v.kind === "view" || v.kind === "form") && was.has(v.palette) && !known.current.has(v.palette));
    if (!gone) return;
    reset();
    setToast({ style: "failure", title: `${was.get(gone.palette) ?? gone.palette} is gone`, message: "Its palette was removed or switched off" });
  }, [sources]); // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * Up at the top of an empty root walks the search history (the query
   * becomes the entry; Up again the one before, Down the one after, past
   * the newest the box empties); the list under it searches as usual, so
   * Enter picks what the query finds. Escape clears the query as always.
   * The history is fetched on the first Up of a show.
   */
  const recall = (dir: 1 | -1): boolean | void => {
    if (view.kind !== "root" || !prefs.searchHistory || !props.history || cur.cursor !== 0) return false;
    const walking = histIdx >= 0 && hist.current?.[histIdx] === query;
    if (!walking && (query || dir === -1)) return false;
    const step = (list: string[]) => {
      const next = (walking ? histIdx : -1) + dir;
      if (next >= list.length) return;
      keyAt.current = performance.now();
      nav.setQuery(next < 0 ? "" : list[next]);
      cur.reset();
      setHistIdx(next);
    };
    if (hist.current) return hist.current.length ? step(hist.current) : false;
    props.history().then((list) => { hist.current = list; if (list.length) step(list); }, () => { hist.current = []; });
  };
  const start = useCallback((level: Level, inPlace = false) => {
    // A palette level naming a view palette (a bar item's `{ palette }` menu) opens as a view level, as `enter` would.
    if (level.kind === "palette" && byKey.get(level.palette)?.view === "view") level = { kind: "view", palette: level.palette, args: level.args };
    // In place, a view level of the same palette keeps the tree it has (the item rendered again must not blank it while a fresh tree is asked for).
    if (inPlace) return nav.patch((v, depth) => (depth !== 1 ? v : level.kind === "view" && v.kind === "view" && v.palette === level.palette ? { ...level, spec: level.spec ?? v.spec } : level));
    // A new level starts with no rows: the previous one's would show under its header until the new search answers.
    nav.restart(level); setFound([]); cur.reset(); setPaletteFilter(undefined); setSel(null); setActionsOpen(false); setConfirming(null); setToast(null); setBusy(false); setReportSeq((n) => n + 1); focusInput();
  }, [nav.restart, nav.patch, cur.reset, byKey]);
  /** Whether a push names this level, by its identity as `open` reports it: a source's palette, else a bar item's key; a palette and a bar item of one name never cross. */
  const names = useCallback((v: Level, u: ViewUpdate): v is Extract<Level, { kind: "view" }> & { spec: ViewSpec } => {
    if (v.kind !== "view" || !v.spec) return false;
    const s = byKey.get(v.palette), b = s ? undefined : barOf(v.palette);
    const hit = s ? !u.bar && u.extension === s.extension && u.palette === s.palette : !!b && !u.palette && u.extension === b.extension && u.bar === b.bar;
    return hit && (u.id == null || (v.spec.id ?? VIEW_ID) === u.id);
  }, [byKey]);
  /** A push lands on the level it names: the spec whole, or its tree alone into the level's spec (actions, title and input kept); a message or the shown state goes to the surface page of the level on top. */
  const update = useCallback((u: ViewUpdate) => {
    if (u.post || typeof u.shown === "boolean") {
      if (!names(level.current, u)) return;
      if (u.post?.pal === "message" || u.post?.pal === "settings") surfaceRef.current?.post({ pal: u.post.pal, data: u.post.data });
      if (u.post?.pal === "storage" && typeof u.post.key === "string") surfaceRef.current?.post({ pal: "storage", key: u.post.key, value: u.post.value ?? null });
      if (typeof u.shown === "boolean") surfaceRef.current?.post({ pal: u.shown ? "shown" : "hidden" });
      return;
    }
    const spec = u.spec;
    if (!spec || typeof spec !== "object" || !spec.tree) return;
    nav.patch((v) => (names(v, u) ? { ...v, spec: "actions" in spec && Array.isArray(spec.actions) ? toView(spec) : { ...v.spec, tree: spec.tree, touch: spec.touch && toView({ tree: spec.tree, actions: [], touch: spec.touch }).touch } } : v));
  }, [nav.patch, names]);
  const trigger = useCallback((name: string) => { const top = level.current; if (top.kind === "view" && byKey.get(top.palette)?.on?.includes(name)) reask(name); }, [byKey, reask]);
  // Not memoised: `setQuery` reads this render's level, query and hold (a memo on it kept the first render's).
  const type = (q: string) => { setQuery(q); focus(); };
  const filter = (id: string) => { setPaletteFilter(id); cur.reset(); };
  // `applyEffect` closes over this render's stack, so the handle is rebuilt per render (cheap: an object).
  const apply = (item: Item, effect: Effect, args?: unknown) => applyEffect(item, effect, args !== undefined ? { args } : undefined);
  // On a touch screen what is typed at the root is a step of its own: back clears it before it leaves.
  const typed = props.touch && nav.depth === 1 && query !== "";
  const goBack = () => (confirming ? closeConfirm() : actionsOpen ? closeActions() : nav.depth > 1 ? pop() : typed ? setQuery("") : undefined);
  useImperativeHandle(ref, () => ({ reset, open: openPalette, switch: switchTo, start, type, focus: (asked?: boolean) => (asked && !surfaceRef.current ? input.current?.focus() : focus()), filter, apply, shown, toast: setToast, update, trigger, missing: missingFromLink, back: goBack }));
  const layers = nav.depth - 1 + (actionsOpen || confirming ? 1 : 0) + (typed ? 1 : 0);
  const onLayers = props.onLayers;
  useEffect(() => { onLayers?.(layers); }, [layers, onLayers]);

  // The item's own actions first (the default "Open" when it declares none;
  // a welcome tip declares `[]`, so Enter on it shows its detail), then the
  // shell's. With no item (nothing matched) the shell's still stand, so cmd+k
  // has somewhere to go.
  const actions = useMemo<Action[]>(() => {
    const a: Action[] = [];
    // A view level's actions are the view's own, with their keys, plus the link (Escape leaves). A form has its submit and nothing else listed; ⌘⇧C still copies its link.
    const link: Action = { id: LINK, title: "Copy deep link", icon: { kind: "glyph", value: "⌘" }, shortcut: "cmd+shift+c", section: "Link" };
    const linkable = !!onLink && !!linkFor(view, current, query);
    const panel: Action[] = surfaceView && onPanelMode ? [
      { id: BIG, title: panelMode === "big" ? "Normal panel size" : "Enlarge panel", icon: { kind: "glyph", value: panelMode === "big" ? "⇲" : "⇱" }, shortcut: "cmd+shift+f", section: "pal" },
      { id: CORNER, title: panelMode === "corner" ? "Normal panel size" : "Panel in the corner", icon: { kind: "glyph", value: panelMode === "corner" ? "⇱" : "⇲" }, shortcut: "cmd+shift+j", section: "pal" },
    ] : [];
    // Rows marked in a view: its multi actions, and the hidden ones its keys route (the arrows still move the cursor); then the way out.
    if (view.kind === "missing") return missingAction(view) ? [missingAction(view)!] : [];
    if (view.kind === "view") return sel ? [...(view.spec?.actions ?? []).filter((x) => x.multi || x.hidden), CLEAR_ACTION] : [...(view.spec?.actions ?? []), ...(linkable ? [link] : []), ...panel];
    if (view.kind === "form") return linkable ? [{ ...link, hidden: true }] : [];
    if (view.kind === "show") return view.actions ?? [];
    // Rows marked: only what works on several (the `multi` actions every marked row carries), and the way out.
    if (sel) return [...multiActions(sel.items, anchor), CLEAR_ACTION];
    if (current) {
      const isPalette = current.palette === PALETTES, isTip = current.palette === WELCOME, isAsk = !!current.push;
      a.push(...(current.actions ?? [isPalette ? { ...OPEN, title: `Open ${current.name}` } : isAsk ? { ...OPEN, title: current.name } : OPEN]));
      if (view.kind === "root" && !isPalette && !isTip && !isAsk && current.palette !== FALLBACK) a.push({ id: BROWSE, title: `Browse ${titleOf(current.palette!)}`, icon: { kind: "glyph", value: "›" }, shortcut: "cmd+shift+b", section: "Navigate" });
      if (!paneless) a.push({ id: DETAIL, title: showDetail ? "Hide details" : "Show details", shortcut: "cmd+i", section: "View" });
      else if (previewable(current)) a.push({ id: DETAIL, title: "Preview", shortcut: "cmd+i", section: "View" });
    }
    if (linkable) a.push(link);
    if (linkable && pins && current?.palette && args === undefined && !byKey.get(current.palette)?.input) a.push(...pins.actions);
    // The shell's own, one "pal" section: a ranking to reset (a row frecency could have remembered: an indexed or palette row; not a tip, a fallback, a "more" row or a suggestion), the refresh, the panel's shape, Settings, the tips.
    if (current && onForget && current.source && (view.kind === "root" || (view.kind === "palette" && args === undefined)) && current.palette !== WELCOME && !current.push && !current.muted && current.palette !== FALLBACK && current.id !== ASK_ID && (!current.group || current.group === FREQUENT))
      a.push({ id: FORGET, title: "Reset ranking for this item", icon: { kind: "glyph", value: "↺" }, section: "pal" });
    // An indexed level only: an input palette or a drill-in lists per keystroke anyway. A menu level's refresh renders its bar item again.
    if (onRefresh && (view.kind === "root" || (view.kind === "palette" && !scope?.input && args === undefined) || view.kind === "menu"))
      a.push({ id: REFRESH, title: view.kind === "root" ? "Refresh everything" : `Refresh ${view.kind === "menu" ? view.title : titleOf(view.palette)}`, icon: { kind: "glyph", value: "↻" }, shortcut: "cmd+r", section: "pal" });
    if (onCompact && (view.kind === "root" || view.kind === "palette")) a.push({ id: COMPACT, title: compact ? "Full panel" : "Compact panel", icon: { kind: "glyph", value: compact ? "⇔" : "⇹" }, shortcut: "cmd+shift+m", section: "pal" });
    if (onSettings && view.kind === "root") a.push({ id: SETTINGS, title: "Open Settings", icon: { kind: "glyph", value: "⚙" }, shortcut: "cmd+,", section: "pal" });
    if (onWelcome && view.kind === "root" && !byKey.has(WELCOME)) a.push({ id: TIPS, title: "Show tips again", icon: { kind: "glyph", value: "?" }, section: "pal" });
    return a;
  }, [current, view, showDetail, byKey, pins, onSettings, onRefresh, onWelcome, onLink, onForget, onCompact, onPanelMode, panelMode, surfaceView, compact, paneless, scope, args, query, sel, anchor]);
  /** The actions on show: Enter and ⌘Enter are the first two of these, the footer and the panel list them; a `hidden` action only routes its key. */
  const listed = useMemo(() => actions.filter((a) => !a.hidden), [actions]);
  /** What Enter and ⌘Enter run: the listed actions, less "Clear selection" (Escape's), which is never a row's primary. */
  const runnable = useMemo(() => (sel ? listed.filter((a) => a.id !== CLEAR) : listed), [listed, sel]);

  // The envelope's copy/open/hide are the caller's; the toast shows here, a
  // push/show opens its level, a view replaces the tree of the view level it
  // came from (the game loop) or opens one from a list, a form opens a form
  // level or, answering that form's submit, shows it again with its errors.
  // Any other answer to a submit closes the form first: the pick is done.
  const applyEffect = (item: Item, e: Effect, c: Ctx | undefined, submit = false, action?: string) => {
    let top = level.current;
    // An answer to a preview's action closes it and lands on the level it previewed (the view's next tree replaces that view's).
    if (top.kind === "show" && top.from) { pop(); top = nav.stack[nav.stack.length - 2]?.view ?? top; }
    if (submit && !e.form && top.kind === "form") pop();
    if (e.toast) setToast({ style: e.toast.style ?? "success", title: e.toast.title, message: e.toast.message });
    if (e.push) enter(sourceKey(e.push), e.push.args, e.push.query, e.push.title, e.push.placeholder);
    if (e.show) push({ kind: "show", detail: { caption: e.show.caption, title: e.show.title, chips: e.show.chips, stats: e.show.stats, markdown: e.show.markdown, metadata: e.show.metadata }, title: e.show.title, palette: item.palette, ...(e.show.actions?.length && { from: item, ctx: c, actions: e.show.actions.map(toAction) }) });
    if (e.view) {
      // The next tree of the view it came from, if that is still the level on top; else a fresh level.
      if (top.kind === "view" && top.palette === item.palette) nav.replace({ ...top, spec: e.view });
      else if (top.kind !== "view") push({ kind: "view", palette: item.palette!, spec: e.view });
    }
    if (e.form) {
      if (submit && top.kind === "form") nav.replace({ ...top, spec: toForm(e.form) });
      else push({ kind: "form", palette: item.palette!, args: c?.args, spec: toForm(e.form), from: item, action, key: ++formSeq.current, ...(c?.ids && { ids: c.ids }) });
    }
  };
  // A failed pick names what it tried, in the extensions' own voice: "Could not open", "Could not copy URL", "Could not submit".
  const pickItem = (item: Item, action?: string, c: Ctx | undefined = ctx, submit = false) =>
    Promise.resolve(onPick(item, query, action, c)).then(
      (r) => { applyEffect(item, (r ?? {}) as Effect, c, submit, action); setSuggestSeq((n) => n + 1); },
      (e) => {
        // A view's or a preview's item carries no actions: the level's name them.
        const title = submit ? "submit" : (item.actions ?? actions).find((x) => x.id === action)?.title ?? "open";
        setToast({ style: "failure", title: `Could not ${title[0].toLowerCase()}${title.slice(1)}`, message: String(e) });
      },
    );

  /**
   * The form level's submit: a pick addressed to the form's `id` (else the
   * item it came from) with the submit action and the values in the ctx.
   * One at a time, as for a view.
   */
  const submitForm = (values: FormValues) => {
    if (view.kind !== "form" || busy) return;
    setBusy(true);
    const item: Item = { ...view.from, id: view.spec.id ?? view.from.id };
    pickItem(item, view.spec.submit.id, { ...ctx, values, ...(view.ids && { ids: view.ids }) }, true).finally(() => setBusy(false));
  };
  /** Enter from outside the fields (the footer's hint): the form validates and submits as from inside. */
  const requestSubmit = () => formEl.current?.querySelector("form")?.requestSubmit();

  /**
   * A pick from the view level: addressed to the view's id with the action's
   * id. One at a time, and the search row sweeps meanwhile; a key pressed
   * while the tree is on its way waits in `queue` (`viewCommand`) and is
   * resolved against the tree the reply brings, so a "hit" typed a beat
   * early lands on the hand it was meant for, or on nothing if that hand
   * is over.
   */
  const pickView = (a: Action, values?: FormValues, ids?: string[]) => {
    if (view.kind !== "view" || !view.spec || busy) return;
    const s = byKey.get(view.palette);
    setBusy(true);
    const item: Item = { id: view.spec.id ?? VIEW_ID, name: view.spec.title ?? titleOf(view.palette), palette: view.palette, source: s && { extension: s.extension, palette: s.palette } };
    pickItem(item, a.id, values || ids ? { ...ctx, ...(values && { values }), ...(ids && { ids }) } : ctx).finally(() => setBusy(false));
  };

  /**
   * A key in a view level: Enter and ⌘Enter are the first two listed
   * actions, a modifier combo the action carrying it, and with
   * `keys: "actions"` a bare key (`h`, `space`, `backspace`, `up`) too, any
   * of an action's shortcuts matching. While a pick is in flight the key
   * waits in `queue` (`VIEW_QUEUE` at most, the rest dropped; a control's
   * action replaces its own waiting one) and is run by
   * the effect below once the reply's tree is in. Declined (`false`) when
   * no action carries the key.
   */
  const viewCommand = (cmd: ViewCommand): boolean | void => {
    if (view.kind !== "view" || !view.spec) return false;
    if (busy) {
      // A control's action already waiting takes the newer values in its place: a slider's drag leaves one set, its latest, not a queue full of stale ones with the last dropped.
      const same = cmd.type === "action" && cmd.values ? queue.current.findIndex((q) => q.type === "action" && !!q.values && q.id === cmd.id) : -1;
      if (same >= 0) queue.current[same] = cmd;
      else if (queue.current.length < VIEW_QUEUE) queue.current.push(cmd);
      return;
    }
    const inp = view.spec.input;
    if (inp) {
      // The field's Enter and Escape are picks carrying the text; a key that queued before the field opened is typed into it (`space` and `backspace` included), so the first letters after a mode key are not lost.
      if (cmd.type === "submit" || cmd.type === "primary") { const a = actions.find((x) => x.id === inp.submit); if (!a) return false; setActionsOpen(false); return pickView(a, { input: query }); }
      if (cmd.type === "cancel") { const a = inp.cancel ? actions.find((x) => x.id === inp.cancel) : undefined; return a ? run(a) : pop(); }
      if (cmd.type === "key") {
        if (cmd.key === "backspace") { setQuery(query.slice(0, -1)); return; }
        const ch = cmd.key === "space" ? " " : cmd.key.length === 1 ? cmd.key : undefined;
        if (ch === undefined) return false;
        setQuery(query + ch);
        return;
      }
    }
    if (cmd.type === "submit" || cmd.type === "cancel") return false;
    // A click on a node carrying `action` (View.tsx): the action of that id, listed or hidden, with what the control read (a slider's fraction).
    if (cmd.type === "action") { const a = actions.find((x) => x.id === cmd.id) ?? touchView?.actions?.find((x) => x.id === cmd.id); if (!a) return false; if (cmd.values && !a.confirm) { setActionsOpen(false); focus(); return pickView(a, cmd.values); } return run(a); }
    if (cmd.type === "primary" || cmd.type === "secondary") {
      const a = runnable[cmd.type === "primary" ? 0 : 1];
      return a ? run(a) : sel && cmd.type === "primary" ? noMulti() : false;
    }
    const combo = cmd.type === "shortcut" ? cmd.combo : view.spec.keys === "actions" ? cmd.key : undefined;
    if (combo === undefined) return false;
    let a = actions.find((x) => hasShortcut(x, combo));
    // A shifted arrow with no action of its own is the plain arrow's; over markable rows it also marks, from the row the cursor leaves to the one it lands on (the effect below, once the tree is in).
    const dir = !a && cmd.type === "shortcut" && view.spec.keys === "actions" ? shiftedArrow(combo) : undefined;
    if (dir) { a = actions.find((x) => hasShortcut(x, dir)); if (a && viewRows.length) stepFrom.current = viewCursor(view.spec.tree) ?? null; }
    if (!a && sel) { const one = view.spec.actions.find((x) => !x.hidden && hasShortcut(x, combo)); if (one) return oneRow(one); }
    return a ? run(a) : false;
  };
  /** A long press on a touch view's row (`NodeBase.hold`): its action, then the actions under that action's title once the tree it answers with is in. */
  const holding = useRef<string | null>(null);
  const [heldTitle, setHeldTitle] = useState<string | undefined>(undefined);
  const onHoldNode = (id: string) => { if (viewCommand({ type: "action", id }) === false) return; holding.current = id; bump((n) => n + 1); };
  useEffect(() => {
    if (!holding.current || busy) return;
    const id = holding.current;
    holding.current = null;
    setHeldTitle((touchView?.actions ?? actions).find((a) => a.id === id)?.title);
    setActionsOpen(true);
  });
  /** The row a shifted arrow left, while its action's tree is on the way; null when the cursor was on no markable row. */
  const stepFrom = useRef<string | null | undefined>(undefined);
  /** A step's marks are set in this commit: the queue waits for the render that has them, so a key queued behind the arrow runs over them. */
  const stepped = useRef(false);
  // A new tree in a view: marks of rows it no longer has drop out, and a shifted arrow's step marks from the row it left to the one it landed on.
  useEffect(() => {
    if (viewPalette === undefined) { stepFrom.current = undefined; return; }
    const from = stepFrom.current;
    stepFrom.current = undefined;
    const i = from ? viewRows.findIndex((r) => r.id === from) : -1, j = viewRows.findIndex((r) => r.id === viewCursor(spec?.tree));
    setSel((s) => { const kept = s && s.palette === viewPalette ? prune(s, viewRows) : s; return from !== undefined && j >= 0 ? step(kept, viewRows, i >= 0 ? i : j, j) ?? (i < 0 && markable(viewRows[j]!) ? toggle(kept, viewRows[j]!) : null) : kept; });
    if (from !== undefined) { stepped.current = true; bump((n) => n + 1); }
  }, [spec?.tree]);
  const [, bump] = useState(0);
  // The queue drains one key per settled tree; leaving the level, or landing on another, drops what was waiting.
  const lastLevel = useRef(levelKey);
  useEffect(() => {
    if (lastLevel.current !== levelKey) { lastLevel.current = levelKey; queue.current.length = 0; return; }
    if (levelKey === null || busy || view.kind !== "view" || !view.spec) return;
    if (stepped.current) { stepped.current = false; return; }
    // A key no action carries any more (the hand is over) is dropped, and the next one tried.
    while (queue.current.length) if (viewCommand(queue.current.shift()!) !== false) break;
  });

  /** `confirmed`: the user already said yes to `a.confirm`. */
  const run = (a: Action, confirmed = false) => {
    setActionsOpen(false); setHeldTitle(undefined);
    if (a.confirm && !confirmed) return setConfirming(a);
    setConfirming(null);
    focus();
    switch (a.id) {
      case SETTINGS: onSettings?.(); break;
      case REFRESH: onRefresh?.(view.kind === "palette" ? scope : undefined); break;
      case TIPS: onWelcome?.(); break;
      case LINK: { const l = linkFor(view, current, query); if (l) onLink?.(l); break; }
      case DETAIL: if (paneless) { if (current) preview(current); } else setShowDetail((s) => !s); break;
      case COMPACT: onCompact?.(); break;
      case BIG: togglePanel("big"); break;
      case CORNER: togglePanel("corner"); break;
      case CLEAR: setSel(null); break;
      case MISSING: installMissing(); break;
      case FORGET:
        if (current && onForget) Promise.resolve(onForget(current)).then(
          (had) => setToast(had ? { style: "success", title: "Ranking reset", message: `${current.name} ranks as never picked` } : { style: "success", title: "Nothing to reset", message: `${current.name} had no ranking` }),
          (e) => setToast({ style: "failure", title: "Could not reset", message: String(e) }),
        );
        break;
      case BROWSE: if (current) push({ kind: "palette", palette: current.palette! }); break;
      case SUBMENU: if (current && view.kind === "menu") push(menuLevel(view.key, current.name, view.submenus[current.id] ?? [])); break;
      default:
        if (pins?.actions.some((p) => p.id === a.id)) { const l = linkFor(view, current, query); if (l && current) pins.run(current, a.id, l); break; }
        // A preview's action: picked on what it previews, one at a time; the answer closes it (`applyEffect`).
        if (view.kind === "show") {
          const from = view.from;
          if (!from || busy) return;
          setBusy(true);
          pickItem(from, view.bare ? undefined : a.id, view.ctx).finally(() => setBusy(false));
          return;
        }
        // A surface's level: the page runs its actions (`pal.onAction`), the extension hears of them only if the page tells it.
        if (view.kind === "view") {
          if (surfaceView) return surfaceRef.current?.post({ pal: "action", id: a.id });
          // A multi action over the view's marked rows: every marked id rides in the ctx, the cursor's first; the marks go with it.
          if (sel && a.multi && !busy) { const ids = pickIds(sel, viewRows.find((r) => r.id === viewCursor(view.spec?.tree))); setSel(null); return pickView(a, undefined, ids); }
          return pickView(a);
        }
        // The picker's answer: the marked ids, else the row's; the level is the CLI's, so nothing else runs.
        if (picker) {
          const ids = sel ? pickIds(sel, current) : current && !current.disabled ? [current.id] : [];
          if (ids.length) onPickReply?.(picker.token, ids);
          return;
        }
        // A multi action: one pick addressed to the marked row on screen, every marked id in the ctx; the marks go with it.
        if (sel && a.multi && anchor) {
          const ids = pickIds(sel, current);
          setSel(null);
          pickItem(anchor, a.id, { ...ctx, ids });
          return;
        }
        if (!current || current.disabled) return;
        // A fallback "Ask" row opens its palette with the query typed; nothing to pick.
        if (current.push) { enter(sourceKey(current.push), current.push.args, current.push.query, current.push.title); return; }
        // A palette row drills in; the pick only records the choice.
        if (current.palette === PALETTES) enter(current.id);
        // Typed arguments (the fields beside the query): an action that takes them runs with what was typed, once every required one has a value.
        if (argRow === current && takesArgs(current, a)) {
          const miss = current.args!.filter((g) => g.required && !(argValues[g.id] ?? "").trim()).map((g) => g.id);
          if (miss.length) { setArgInvalid(new Set(miss)); focusArg(miss[0]); return; }
          pickItem(current, current.actions ? a.id : undefined, { ...ctx, values: argValues });
          return;
        }
        pickItem(current, current.actions ? a.id : undefined);
    }
  };

  // The dropdown is a palette's own `filters`; the root has none (a palette is picked from the list instead).
  const filterSpec = view.kind === "palette" && scope?.filters?.length
    ? { options: scope.filters, value: scopeFilter!, onChange: (id: string) => { setPaletteFilter(id); cur.reset(); } }
    : undefined;

  /** In a show view the arrows scroll the text; a page is most of the view. */
  const scrollShow = (lines: number, page = false) => {
    const el = show.current;
    if (!el) return false;
    el.scrollBy({ top: page ? lines * el.clientHeight * 0.85 : lines * 40 });
  };

  /** In a menu level, any row's action carrying `combo` as its shortcut (a menu's shortcuts work from anywhere in it); the cursor moves to that row. */
  const menuShortcut = (combo: string): Action | undefined => {
    if (view.kind !== "menu") return undefined;
    const i = hits.findIndex((h) => !h.item.disabled && h.item.actions?.some((x) => hasShortcut(x, combo)));
    if (i < 0) return undefined;
    cur.set(i);
    return hits[i].item.actions?.[0];
  };
  /**
   * A bare `left`, `right` or `backspace` in a list level while nothing is
   * typed (the caret has nowhere to go): the action carrying that key on
   * the row under the cursor (a folder's "Browse" on `right`); for `left`
   * and `backspace` else on any row of the level (the `..` row's "Go up"
   * from anywhere in a browsed folder), picked on that row and the cursor
   * moved to it. Declined when no row carries it, so the key keeps its
   * native effect.
   */
  const rowKey = (key: string): boolean | void => {
    if (!isList || query || isGrid) return false;
    const own = current?.actions?.find((x) => hasShortcut(x, key));
    if (own && !current?.disabled) return run(own);
    if (key === "right") return false;
    const i = hits.findIndex((h) => !h.item.disabled && h.item.actions?.some((x) => hasShortcut(x, key)));
    if (i < 0) return false;
    const row = hits[i].item;
    const a = row.actions?.find((x) => hasShortcut(x, key));
    if (!a) return false;
    cur.set(i);
    // Not `run`: that reads this render's `current`; the pick is addressed to the row found (a confirm waits for the cursor to land on it).
    if (a.confirm) { setConfirming(a); return; }
    setActionsOpen(false);
    focus();
    pickItem(row, a.id);
  };

  /**
   * A bare Backspace with nothing typed: the row's own action carrying it
   * first (`rowKey`), else, with `prefs.backspaceBack`, back a level as
   * `cmd+backspace` goes (never at the root; a show level goes back as Enter
   * does; a view's keys are its own, and its text field types; a form's
   * fields own it). With text in the box it is typing.
   */
  const backspace = (): boolean | void => {
    if (query) return false;
    if (isList) { const own = rowKey("backspace"); if (own !== false) return own; }
    if (view.kind === "view") return viewInput ? false : viewCommand({ type: "key", key: "backspace" });
    if (view.kind === "form" || !prefs.backspaceBack || nav.depth === 1) return false;
    return pop();
  };

  const move = (dir: "up" | "down" | "left" | "right"): boolean | void => {
    if (view.kind === "form") return false;
    // In a view's text field the arrows move the caret.
    if (view.kind === "view") return viewInput ? false : viewCommand({ type: "key", key: dir });
    if (view.kind === "show") return dir === "down" || dir === "up" ? scrollShow(dir === "down" ? 1 : -1) : false;
    if (dir === "left" || dir === "right") { if (!isGrid) return rowKey(dir); cur.move(dir === "right" ? 1 : -1); return; }
    if ((dir === "up" || (dir === "down" && histIdx >= 0)) && recall(dir === "up" ? 1 : -1) !== false) return;
    cur.move((dir === "down" ? 1 : -1) * (isGrid ? (list.current?.columns() ?? columns) : 1));
  };
  /** A shifted arrow in a list level: Mail's range (`step`), the row left and the row landed on marked, or the row left unmarked on the way back toward where the range started. */
  const markAndMove = (dir: "up" | "down" | "left" | "right"): boolean | void => {
    if (!isList || (!isGrid && (dir === "left" || dir === "right"))) return move(dir);
    const back = dir === "up" || dir === "left";
    const by = isGrid && (dir === "up" || dir === "down") ? (list.current?.columns() ?? columns) : 1;
    const from = cur.cursor, to = Math.max(0, Math.min(from + (back ? -by : by), hits.length - 1));
    setSel((s) => step(s, hits.map((h) => h.item), from, to));
    cur.set(to);
  };

  /** A cmd+N pick (`ordinals`) on a row the cursor was not on waits for the cursor's render: `run` reads the row under it. */
  const runAt = useRef<number | null>(null);
  useEffect(() => {
    if (runAt.current === null || runAt.current !== cur.cursor) return;
    runAt.current = null;
    if (current && listed[0]) run(listed[0]);
  });

  useKeys(
    {
      move: ({ dir }) => move(dir),
      jump: ({ to }) => {
        if (view.kind === "view" || view.kind === "form") return false;
        if (view.kind === "show") { const el = show.current; if (!el) return false; if (to === "home") el.scrollTo({ top: 0 }); else if (to === "end") el.scrollTo({ top: el.scrollHeight }); else scrollShow(to === "pageDown" ? 1 : -1, true); return; }
        if (to === "home") cur.set(0);
        else if (to === "end") cur.set(cur.last);
        else cur.move((to === "pageDown" ? 1 : -1) * (list.current?.pageSize() ?? 10));
      },
      jumpTo: ({ index }) => {
        if (view.kind === "view" || view.kind === "form" || index >= hits.length) return false;
        if (!ordinals) return cur.set(index);
        if (index === cur.cursor) { if (current && listed[0]) run(listed[0]); return; }
        runAt.current = index;
        cur.set(index);
      },
      // Enter and cmd+enter are a row's: with nothing under the cursor the shell's actions wait in the panel.
      // A form's fields take them first (Form's own scope); reaching here means focus is elsewhere, so the form is asked to submit.
      primary: () => (view.kind === "show" ? (listed[0] ? run(listed[0]) : pop()) : view.kind === "missing" ? (listed[0] ? run(listed[0]) : false) : view.kind === "form" ? requestSubmit() : view.kind === "view" ? viewCommand({ type: "primary" }) : sel ? (runnable[0] ? run(runnable[0]) : noMulti()) : current && listed[0] ? run(listed[0]) : false),
      secondary: () => (view.kind === "form" ? requestSubmit() : view.kind === "view" ? viewCommand({ type: "secondary" }) : sel ? (runnable[1] ? run(runnable[1]) : false) : current && listed[1] ? run(listed[1]) : false),
      actions: () => (listed.length ? setActionsOpen(true) : false),
      // Under the switcher's hold Escape is the cancel, whatever is typed: the hide reaches the shell (switcher.rs `on_hidden`).
      escape: () => (hold ? onHide() : view.kind === "view" && viewInput ? viewCommand({ type: "cancel" }) : sel ? setSel(null) : query ? setQuery("") : nav.depth > 1 ? pop() : picker ? onPickReply?.(picker.token, null) : onHide()),
      back: () => (query || nav.depth === 1 ? false : pop()),
      // Without a filter, Tab is still swallowed: it would otherwise walk focus out of the input. A view gets it as the bare key `tab` (and `shift+tab` as a combo), so a picker can move its focus.
      // A row that completes (`Item.complete`, a web suggestion) puts its text in the box, ahead of the level's own Tab.
      filter: current?.complete && view.kind !== "view" ? () => completeTo(current.complete!) : filterSpec ? ({ dir }) => {
        const o = filterSpec.options, i = o.findIndex((x) => x.id === filterSpec.value);
        filterSpec.onChange(o[(i + dir + o.length) % o.length].id);
      } : view.kind === "view" && !viewInput ? ({ dir }) => { viewCommand(dir === 1 ? { type: "key", key: "tab" } : { type: "shortcut", combo: "shift+tab" }); }
      // fzf's Tab in a multi palette or picker (none of them has a filter dropdown): mark and step, whatever is typed.
      : multiLevel ? ({ dir }) => { if (current) { toggleAt(cur.cursor); cur.move(dir); } } : () => {},
      detail: () => (view.kind === "show" && view.from ? pop() : view.kind === "view" || view.kind === "form" || view.kind === "show" ? false : paneless ? (current ? preview(current) : false) : setShowDetail((s) => !s)),
      shortcut: ({ combo }) => {
        if (combo === "cmd+," && onSettings) return onSettings();
        if (combo === "cmd+shift+m" && onCompact) return onCompact();
        if (combo === "cmd+shift+f" && surfaceView && onPanelMode) return togglePanel("big");
        if (combo === "cmd+shift+j" && surfaceView && onPanelMode) return togglePanel("corner");
        if (view.kind === "view") return viewCommand({ type: "shortcut", combo });
        const a = actions.find((x) => hasShortcut(x, combo)) ?? menuShortcut(combo);
        if (a) return run(a);
        // A row's own key while rows are marked, for an action that works on one: say so rather than run it on one, or nothing.
        const one = sel && anchor?.actions?.find((x) => !x.hidden && hasShortcut(x, combo));
        if (one) return oneRow(one);
        // A shifted arrow nothing claims marks the row and moves the cursor in a list; elsewhere it moves as the bare arrow does.
        const dir = shiftedArrow(combo);
        return dir ? markAndMove(dir) : false;
      },
      // A bare key in a menu level runs the row carrying it, while nothing is typed; in a view's text field it is typing; `x` in a `multi` palette marks the row and steps down.
      key: ({ key }) => {
        if (isMenu && !query) { const a = menuShortcut(key); if (a) return run(a); }
        if (key === "x" && multiLevel && !query && current) { toggleAt(cur.cursor); cur.move(isGrid ? (list.current?.columns() ?? columns) : 1); return; }
        if (key === "backspace") return backspace();
        // A preview's bare keys are its actions' (`m` marks read); Space closes it, as it opened it.
        if (view.kind === "show" && view.from) { const a = actions.find((x) => hasShortcut(x, key)); if (a) return run(a); if (key === "space") return pop(); return false; }
        return view.kind === "view" && !viewInput ? viewCommand({ type: "key", key }) : false;
      },
    },
    { input },
  );

  const isShow = view.kind === "show";
  const showTitle = view.kind === "show" ? view.title ?? "Output" : "";
  const viewTitle = isView ? spec?.title ?? titleOf(view.palette) : form ? form.spec.title : "";
  /** A source's tile, or for a key that is no source (a bar item's view or menu level, a shown item's palette) the tile of any palette of its extension: every palette wears the manifest's. */
  const iconFor = (key: string | undefined) => {
    const ext = key && (barOf(key)?.extension ?? key.split("/")[0]);
    const s = key ? byKey.get(key) ?? sources.find((x) => x.extension === ext && x.icon) : undefined;
    return s?.icon ? iconOf(s.icon, s.title) : undefined;
  };
  const levelIcon = view.kind === "palette" || view.kind === "view" || view.kind === "form" ? iconFor(view.palette) : view.kind === "show" ? iconFor(view.palette) : isMenu ? iconFor(view.key) : undefined;
  // A palette whose own icon carries no colour (Spotify's search is a plain magnifier) takes its extension's (`SourceInfo.place`, the manifest tile's).
  /** An extension's colour for a place or a glance card: its manifest tile's (`SourceInfo.place`), none when it is near-black. */
  const placeForExtension = (ext: string) => { const bg = sources.find((x) => x.extension === ext && x.place)?.place; return bg && !inkish(bg) ? (bg.startsWith("#") ? bg : `var(--pal-brand-${bg})`) : undefined; };
  const placeKey = view.kind === "palette" || view.kind === "view" || view.kind === "form" || view.kind === "show" ? view.palette : isMenu ? view.key : undefined;
  const levelExt = placeKey && (barOf(placeKey)?.extension ?? placeKey.split("/")[0]);
  const extensionPlace = levelExt ? placeForExtension(levelExt) : undefined;
  // The glance strip over the empty root: each card in its extension's colour (an instance's key, `gmail@work/unread`, is its extension's).
  const glanceCards: GlanceCard[] = view.kind === "root" && !query.trim() && !compact ? (props.glance ?? []).map((g) => ({ ...g, icon: g.icon ? iconOf(g.icon, g.label) : undefined, place: placeForExtension(g.key.split("/")[0]) })) : [];
  const isMissing = view.kind === "missing";
  const card = view.kind === "missing" ? missingCard(view) : undefined;
  const crumb = view.kind === "palette" || view.kind === "view" || view.kind === "form" ? { title: ((view.kind === "view" || view.kind === "palette") && view.title) || titleOf(view.palette), icon: levelIcon } : isShow ? { title: showTitle, icon: levelIcon } : isMenu ? { title: view.title, icon: levelIcon } : view.kind === "missing" ? { title: view.info?.title ?? view.extension, icon: view.info?.icon } : undefined;
  // The bottom level has nothing under it to go back to: its crumb is a title, not a button.
  const back = crumb && { ...crumb, onBack: nav.depth > 1 ? pop : undefined };
  const placeholder = view.kind === "root" ? "Search…" : view.kind === "view" ? viewInput?.placeholder ?? "" : view.kind === "show" || view.kind === "form" || view.kind === "missing" ? "" : isMenu ? `Search ${view.title}…` : (view.kind === "palette" ? view.placeholder : undefined) ?? scope?.placeholder ?? `Search ${titleOf(view.palette)}…`;
  /** What Enter runs and the footer names: the field's submit while a view's text field is open, else the first listed action. */
  const primaryAction = viewInput ? actions.find((a) => a.id === viewInput.submit) : runnable[0];
  // A row the cursor is not on (a tap, which hovers nothing first) waits for the cursor's render, as cmd+N does (`runAt`).
  const onPickAt = (i: number) => { if (i !== cur.cursor) { runAt.current = i; return cur.set(i); } if (listed[0]) run(listed[0]); };
  const onMore = props.touch ? (i: number) => { cur.set(i); setActionsOpen(true); } : undefined;
  /** Enter with rows marked and nothing that works on several: say so rather than pick one. */
  const noMulti = () => setToast({ style: "failure", title: "Nothing here works on several rows", message: "Clear the selection (Escape) to pick one" });
  /** A single-row action's key with rows marked. */
  const oneRow = (a: Action) => setToast({ style: "failure", title: `${a.title} works on one row`, message: "Clear the selection (Escape) first" });
  /** The footer's primary hint and Enter handler, one place: the footer draws it, the search row's right side in compact mode, or the cursor row where a design puts the keys. */
  const primaryHint = isShow ? { title: listed[0]?.title ?? "Back" } : form ? { title: form.spec.submit.title, shortcut: submitKey } : (isView || isMissing || current) && primaryAction ? { title: primaryAction.title } : undefined;
  const onPrimary = () => (isShow ? (listed[0] ? run(listed[0]) : pop()) : form ? requestSubmit() : isView ? viewCommand({ type: "primary" }) : isMissing ? primaryAction && run(primaryAction) : sel ? (runnable[0] ? run(runnable[0]) : noMulti()) : current && listed[0] && run(listed[0]));
  /** The buttons along the bottom of a touch view, in place of the footer. */
  const touchActions = (touchView?.bar ?? []).flatMap((b) => { const a = [...actions, ...(touchView?.actions ?? [])].find((x) => x.id === b.action); return a ? [{ ...a, icon: b.glyph ? { kind: "glyph" as const, value: b.glyph } : a.icon }] : []; });
  const rowHints = compact ? undefined : <Hints primary={primaryHint} actions={listed.length > 0} onPrimary={onPrimary} onActions={() => setActionsOpen(true)} />;
  const glanceStrip = glanceCards.length && props.onGlance ? <GlanceStrip cards={glanceCards} onOpen={props.onGlance} /> : null;
  // ⌥1–⌥4 open the strip's cards (the key code: ⌥1 types "¡"); only over the empty root, so a typed ⌥ character is never taken.
  const glanceKeys = useRef<{ cards: GlanceCard[]; open?: (key: string) => void }>({ cards: [] });
  glanceKeys.current = { cards: glanceCards, open: props.onGlance };
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const m = e.altKey && !e.metaKey && !e.ctrlKey ? /^Digit([1-4])$/.exec(e.code) : null;
      const c = m && glanceKeys.current.cards[+m[1] - 1];
      if (!c || !glanceKeys.current.open) return;
      e.preventDefault(); e.stopPropagation();
      glanceKeys.current.open(c.key);
    };
    window.addEventListener("keydown", down, true);
    return () => window.removeEventListener("keydown", down, true);
  }, []);
  const body = card
    ? <Empty icon={(view.kind === "missing" && view.info?.icon) || { kind: "glyph", value: "\u{f03d7}" }} title={card.title} hint={card.hint} note={card.note} action={primaryAction && <button type="button" className="pal-button" data-primary onClick={() => run(primaryAction)}>{primaryAction.title}</button>} />
    : view.kind === "show"
    ? <div ref={show} className="pal-show" role="document" aria-label={showTitle}><Detail detail={view.detail} loading={view.loading} /></div>
    : view.kind === "view"
    ? (spec && tree ? <SurfaceContext.Provider value={surfaceHost}><View key={touchView ? "touch" : "desk"} tree={tree} touch={touchView ? "own" : props.touch ? "scaled" : undefined} onHold={touchView ? onHoldNode : undefined} label={viewTitle} autoFocus follow={spec.follow} rootRef={viewEl} onAction={(id, values) => viewCommand({ type: "action", id, values })} marked={sel && sel.palette === viewPalette ? idsOf(sel) : undefined} onMark={viewRows.length ? markView : undefined} /></SurfaceContext.Provider> : null)
    : form
    // The title is the search row's (as for a view), so the form draws none of its own.
    ? <div ref={formEl} className="pal-form-level" aria-busy={busy || undefined}><Form key={form.key} fields={form.spec.fields} submitTitle={form.spec.submit.title} cancelTitle={form.spec.cancel} errors={form.spec.errors} onSubmit={submitForm} onCancel={pop} /></div>
    : !hits.length && loading && !query
      // A listing on its way: the rows' shape, faint, so nothing jumps when they land.
      ? <Skeleton />
    : !hits.length
      ? <Empty
          icon={{ kind: "glyph", value: "⌕" }}
          title={query ? (loading ? "Searching…" : `No results for “${query}”`) : loading ? "Loading…" : "Nothing here"}
          hint={query && !scope?.input ? `Try a different word, or ${isMac ? "⌘K" : "Ctrl+K"} for actions` : undefined}
          note={query && view.kind === "root" && sources.length > 0 && extensions < 2 ? `${extensions === 0 ? "No extensions are" : "Only one extension is"} loaded, so there is little to find. Settings (${isMac ? "⌘," : "Ctrl+,"}) › Extensions lists them; the Welcome tips link the guide to adding more.` : undefined}
        />
      : isGrid
        ? <Grid ref={list} id={LIST_ID} hits={hits} cursor={cur.cursor} onCursor={cur.set} onPick={onPickAt} marked={marked} onToggle={toggleAt} onRange={rangeAt} columns={columns} ordinals={ordinals} onMore={onMore} />
        : <List ref={list} id={LIST_ID} hits={hits} cursor={cur.cursor} onCursor={cur.set} onPick={onPickAt} marked={marked} onToggle={toggleAt} onRange={rangeAt} ordinals={ordinals} hints={rowHints} onMore={onMore} />;

  return (
    <Panel
      fits={!card && !isShow && !isView && !isForm && !isGrid && !isMissing && !actionsOpen && !confirming && !props.asking}
      onFit={onPanelFit}
      hold={hold}
      place={extensionPlace ?? placeOf(levelIcon)}
      search={<Search onMore={touchView && !viewInput && !touchActions.length && listed.length ? () => setActionsOpen(true) : undefined} value={query} onChange={setQuery} inputRef={input} back={back} args={argRow ? { fields: argRow.args!, values: argValues, invalid: argInvalid, onChange: setArg, firstRef: argFirst, onEscape: focus } : undefined} filter={filterSpec} listId={isShow || isView || isForm || isMissing ? undefined : LIST_ID} activeId={hits.length ? domId(LIST_ID, cur.cursor) : undefined} popup={isGrid ? "grid" : "listbox"} loading={loading} placeholder={placeholder} readOnly={isShow || isMissing} title={(isView && !viewInput) || isForm ? viewTitle : undefined} hint={compact ? primaryHint : undefined} onHint={compact ? onPrimary : undefined} count={compact ? (sel ? sel.items.length : undefined) : undefined} />}
      aside={!paneless && showDetail && !isShow && !isView && !isForm && !isMissing && (paneDetail ? <Detail detail={paneDetail} loading={paneLoading} /> : <Empty title="No details" />) || (view.kind === "root" && props.dock)}
      footer={compact || (touchView && !viewInput && !touchActions.length) ? undefined : touchView && !viewInput ? <TouchBar actions={touchActions} onRun={(a) => viewCommand({ type: "action", id: a.id })} /> :
        <Footer
          keep={props.touch && !!viewInput}
          icon={isShow || isView || isForm ? levelIcon : current?.icon}
          title={view.kind === "root" ? `${hits.length}${hits.length === LIMIT ? "+" : ""} of ${total}` : isShow ? showTitle : isView || isForm ? viewTitle : card ? card.title : current?.name}
          note={updating && !isShow && !isView && !isForm && !isMenu ? "updating…" : undefined}
          count={(sel ? sel.items.length : undefined)}
          primary={primaryHint}
          actions={listed.length > 0}
          onPrimary={onPrimary}
          onActions={() => setActionsOpen(true)}
        />
      }
      overlay={
        <>
          <Presence show={!!toast} dur="base">{toast && <Toast toast={toast} />}</Presence>
          <Presence show={actionsOpen}><ActionPanel actions={actions} onRun={run} onClose={closeActions} title={isView ? heldTitle ?? viewTitle : current?.name} /></Presence>
          <Presence show={!!confirming}>{confirming && <Confirm title={confirming.confirm!} message={sel && confirming.multi ? `On ${sel.items.length} selected ${sel.items.length === 1 ? "row" : "rows"}` : undefined} action={confirming.title} destructive={confirming.style === "destructive"} onConfirm={() => run(confirming, true)} onCancel={closeConfirm} />}</Presence>
        </>
      }
    >
      {glanceStrip}
      {body}
    </Panel>
  );
});

/** A level's colour for `--pal-place` (Panel `place`): its icon's tile (a brand token or the product's own `#rrggbb`) or a glyph's brand tint; none for any other icon. */
function placeOf(icon: IconSpec | undefined): string | undefined {
  if (icon?.kind === "glyph" && icon.tint && !inkish(icon.tint)) return `var(--pal-brand-${icon.tint})`;
  if (icon?.kind !== "tile" || inkish(icon.bg)) return undefined;
  return icon.bg.startsWith("#") ? icon.bg : `var(--pal-brand-${icon.bg})`;
}

/** A colour too dark to tint by (the `ink` brand, GitHub's; a near-black product colour): its glow and crumb would vanish on the dark panel, so the place stays neutral. */
function inkish(bg: string): boolean {
  if (bg === "ink") return true;
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(bg);
  if (!m) return false;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16));
  // Dark and grey: a saturated colour (YouTube's red, a deep blue) is dark by luminance but glows well.
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 60 && Math.max(r, g, b) - Math.min(r, g, b) < 40;
}
