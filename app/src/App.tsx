import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { Launcher, pickLevel, type LauncherHandle, type LauncherProps, type PanelMode, type PickRow } from "./Launcher";
import { installMissing, missingInfo, opened } from "./store";
import { FALLBACK, WELCOME, iconOf } from "./items";
import { countOpened, countPicked, homeNow, inOver, inPhoneApp, openPhoneApp, phoneApps, phoneHome, tell } from "./phone";
import { PIN_ACTIONS, pin, shareLead } from "./phone-pins";
import { forText, pickTextRow, useTextHits, type PhoneText } from "./phone-text";
import { mark, surface, useCore, usePrefs, useLiveViews } from "./core";
import { Confirm, Presence, type ToastSpec } from "./ui";
import { SHOWN_EVENT } from "./ui/virtual";
import { usePageVisible } from "./visible";
import type { Effect } from "./items";
import type { Item } from "./ui/types";
/** The window to a design's fitted panel height (compact.rs `panel_fit`), or the full height back (`null`). */
const panelFit = (height: number | null) => { invoke("panel_fit", { height }).catch(() => {}); };
/** A glance card's open: the panel steps aside and the bar item is clicked, or with `line` that line's action runs (glance.rs). */
const glanceOpen = (key: string, line?: number) => { invoke("glance_open", { key, line: line ?? null }).catch(() => {}); };
type Glance = NonNullable<LauncherProps["glance"]>;

/** A confirm card the core asks for (`pal://confirm`, deeplink.rs); `null` drops the one up. */
type Ask = { title: string; message?: string; ok: string; cancel: string; token: number };

export type EmbedHandle = Pick<LauncherHandle, "back" | "open" | "type" | "filter" | "focus" | "reset">;

/** The panel as a remote page's home (RemoteShell): never hidden, so a pick that would hide it goes back to the root instead. */
export type AppRemote = {
  /** A touch screen: rows carry their actions button and take a long press (Launcher `touch`). */
  touch: boolean;
  /** The layers over the root, for the page's history (Launcher `onLayers`). */
  onLayers: (layers: number) => void;
  /** The browser's back (one layer off the top), and what a host page asks of an embed (embed.ts). */
  handle: Ref<EmbedHandle>;
  /** The palette the panel starts in and goes back to, for an embed that asked for one. */
  home?: string;
  /** Every pick, as it is made: an embed tells its host. */
  onPick?: (item: Item, action?: string) => void;
  /** A glance card opened: the item's sheet on the page, not the popover on the machine. */
  onGlance: (key: string, line?: number) => void;
  /** Where the app would hide the panel (App `hide`): Escape at the root, or a pick that hides. An embed tells its host. */
  onDismiss?: (reason: "escape" | "pick") => void;
  /** Too narrow for the panel's layout (a phone): no detail pane beside the list (Launcher `narrow`). */
  narrow: boolean;
  /** Beside the root on a wide touch screen: a bar item kept open (Launcher `dock`). */
  dock?: ReactNode;
  /** A text the phone handed over: the root is what can be done with it (phone-text.ts), until `onSearch` types it as a query. */
  text?: PhoneText | null;
  onSearch?: (text: string) => void;
};

const PINS: LauncherProps["pins"] = { actions: PIN_ACTIONS, run: (item, action, link) => { void pin(item, action, link); } };

export default function App({ remote }: { remote?: AppRemote }) {
  const launcher = useRef<LauncherHandle>(null);
  const home = !!remote;
  const start = remote?.home;
  const reset = useCallback(() => { launcher.current?.reset(); if (start) launcher.current?.open(start); }, [start]);
  const hide = useCallback(() => { if (home) reset(); else invoke("hide"); if (inOver()) tell("close"); }, [home, reset]);
  const dismiss = remote?.onDismiss;
  const escaped = useCallback(() => { dismiss?.("escape"); hide(); }, [dismiss, hide]);
  const picked = useCallback(() => { dismiss?.("pick"); hide(); }, [dismiss, hide]);
  useImperativeHandle(remote?.handle, () => ({ back: () => launcher.current?.back(), open: (p) => launcher.current?.open(p), type: (q) => launcher.current?.type(q), filter: (id) => launcher.current?.filter(id), focus: () => launcher.current?.focus(true), reset }), [reset]);
  const { sources, version, bump, showing, search: coreSearch, inline, fallback, lateFallback, suggest, history, dialog, forget, detail, view, pick: corePick, refresh } = useCore(picked);
  const told = remote?.onPick, onSearch = remote?.onSearch;
  const touch = !!remote?.touch;
  // On a touch screen: no first-run tips (they teach the machine's hotkeys). Inside the Android app the phone's own apps lead what is typed, and the home is the phone's (phone.ts).
  const text = remote?.text, textHits = useTextHits(text, sources, fallback, bump);
  const latest = useRef({ sources, glance: [] as Glance });
  latest.current.sources = sources;
  const search = useCallback<NonNullable<LauncherProps["search"]>>(async (q, scope, ctx, onPartial) => {
    const found = await coreSearch(q, scope, ctx, onPartial);
    const hits = text ? found.map((h) => (h.item.actions ? { ...h, item: { ...h.item, actions: forText(h.item.actions, text.editable) } } : h)) : found;
    if (!touch || scope) return hits;
    if (text && !q.trim()) return textHits();
    if (inPhoneApp() && !q.trim()) { const own = phoneHome(hits, latest.current.sources, latest.current.glance.map((g) => g.key)); void shareLead(own); return own; }
    return [...phoneApps(q), ...hits.filter((h) => h.item.palette !== WELCOME)];
  }, [coreSearch, touch, text, textHits]);
  const pick = useCallback<LauncherProps["onPick"]>((item, query, action, ctx) => { if (text && pickTextRow(item, text, { copy: (t) => { tell("copy", t); hide(); }, search: (t) => onSearch?.(t), run: (l) => { tell("run", l); hide(); } })) return; if (text && item.palette === FALLBACK) query = text.text; if (openPhoneApp(item, action)) return hide(); told?.(item, action); if (!showing.current) countPicked(item, latest.current.sources); return corePick(item, query, action, ctx); }, [corePick, told, hide, showing, text, onSearch]);
  const now = useCallback(async (order: string[]) => { const rows = await (text ? [] : suggest(order)); return inPhoneApp() ? homeNow(rows, latest.current.sources) : rows; }, [suggest, text]);
  const entered = useCallback((palette: string) => { countOpened(palette); opened(palette); }, []);
  const own = usePrefs();
  // One box for the phone and pal: the first of the fallback rows (the web, whatever Settings puts next) are always near the top.
  const prefs = useMemo(() => (inPhoneApp() ? { ...own, fallbacksLead: 2 } : own), [own]);
  // The glance strip's cards (glance.rs): read on every show and every few seconds, the bar items' last renders, so the strip says what the bar says.
  const [glance, setGlance] = useState<Glance>([]);
  latest.current.glance = glance;
  const visible = usePageVisible();
  useEffect(() => {
    const read = () => { invoke<Glance>("glance_items").then((g) => setGlance((was) => (JSON.stringify(was) === JSON.stringify(g) ? was : g))).catch(() => {}); };
    window.addEventListener(SHOWN_EVENT, read);
    if (!visible) return () => window.removeEventListener(SHOWN_EVENT, read);
    read();
    const t = setInterval(read, 10_000);
    return () => { clearInterval(t); window.removeEventListener(SHOWN_EVENT, read); };
  }, [visible]);

  // The phone's first home suggests the palettes on the cards, which land after it is listed.
  const carded = inPhoneApp() && glance.length > 0;
  useEffect(() => { if (carded) bump(); }, [carded, bump]);

  // A remote home has no hotkey to show it: the index first listing, and the tab coming back into view, are its shows (the Now rows and the glance asked again).
  const listed = sources.length > 0;
  useEffect(() => { if (listed && start) launcher.current?.open(start); }, [listed, start]);
  // The Android app's links and searches need the palettes to be there.
  useEffect(() => { if (home && listed && !start) tell("ready"); }, [home, listed, start]);
  useEffect(() => {
    if (!home || !listed) return;
    const show = () => { if (document.visibilityState !== "visible") return; launcher.current?.shown(); window.dispatchEvent(new Event(SHOWN_EVENT)); };
    show();
    document.addEventListener("visibilitychange", show);
    return () => document.removeEventListener("visibilitychange", show);
  }, [home, listed]);

  // A trigger (`pal://trigger`: a copy recorded, the network back) lists the palette showing again when it asks for that one under `on` (a view's are re-asked in the Launcher).
  useEffect(() => {
    const un = listen<{ name: string }>("pal://trigger", (e) => { const s = showing.current; if (s && s.view !== "view" && s.on?.includes(e.payload.name)) bump(); });
    return () => {
      un.then((f) => f());
    };
  }, [bump, showing]);

  // hotkey -> painted panel; a palette hotkey names where to open, the switcher's chord adds `hold` and the presses it took before the show as `steps` (switcher.rs); `keep` (general.pop_to_root, pop.rs) leaves the level and query as they were
  useEffect(() => {
    const un = listen<{ t0: number; palette?: string; keep?: boolean; hold?: boolean; steps?: number }>("pal://shown", (e) => {
      if (e.payload.palette) launcher.current?.open(e.payload.palette, { hold: !!e.payload.hold, steps: e.payload.steps });
      else if (e.payload.keep) launcher.current?.shown();
      else launcher.current?.reset();
      window.dispatchEvent(new Event(SHOWN_EVENT));
      requestAnimationFrame(() => mark("hotkey->paint ms", Date.now() - e.payload.t0));
    });
    // The switcher while it holds a palette: a press steps the cursor, the modifier let go (or `pal switch commit`) runs the row under it.
    const unSwitch = listen<{ step?: number; commit?: boolean }>("pal://switch", (e) => launcher.current?.switch(e.payload));
    return () => {
      un.then((f) => f());
      unSwitch.then((f) => f());
    };
  }, []);

  // A `pal://` link (deeplink.rs): the query to type and the filter to pick (after the palette `pal://shown` opened), at the root when asked;
  // a pick's answer to apply with the item it came from (`deliver`); a toast while the panel is up.
  useEffect(() => {
    // `missing`: a link to a palette of an extension that is not loaded (the core's `Missing`, deeplink.rs `known_palette`); the panel opens on its card, Install or Turn on, then that palette.
    type Missing = { name: string; palette?: string | null; state: "not_installed" | "disabled"; registry?: string | null; title: string; tagline: string; icon: unknown };
    type Delivered = { query?: string | null; filter?: string | null; reset?: boolean; effect?: Effect; item?: Item & { args?: unknown }; toast?: { title: string; message?: string | null }; missing?: Missing };
    const un = listen<Delivered>("pal://deeplink", (e) => {
      const p = e.payload;
      if (p.missing) {
        const m = p.missing;
        // A palette key is `ext/palette`; the payload may name the palette alone.
        const palette = m.palette ? (m.palette.includes("/") ? m.palette : `${m.name}/${m.palette}`) : undefined;
        launcher.current?.missing(m.name, palette, { title: m.title || m.name, icon: iconOf(m.icon, m.title || m.name), tagline: m.tagline, state: m.state, installable: true, registry: m.registry ?? undefined });
        return;
      }
      if (p.reset) launcher.current?.reset();
      if (p.query != null) launcher.current?.type(p.query);
      if (p.filter != null) launcher.current?.filter(p.filter);
      if (p.effect && p.item) { const { args, ...item } = p.item; launcher.current?.apply(item, p.effect, args ?? undefined); }
      if (p.toast) launcher.current?.toast({ style: "success", title: p.toast.title, message: p.toast.message ?? undefined } satisfies ToastSpec);
    });
    return () => {
      un.then((f) => f());
    };
  }, []);

  // `pal pick` (pick.rs): the rows as a picker level, the query typed; the answer goes back by token and the panel hides (the core cancels a pending pick on any hide).
  useEffect(() => {
    const un = listen<{ token: number; title: string; multi: boolean; query?: string; rows: PickRow[] }>("pal://pick", (e) => {
      const p = e.payload;
      launcher.current?.start(pickLevel(p.token, p.title, p.rows, p.multi));
      if (p.query) launcher.current?.type(p.query);
    });
    const unCancel = listen<{ token: number }>("pal://pick/cancel", () => launcher.current?.reset());
    return () => {
      un.then((f) => f());
      unCancel.then((f) => f());
    };
  }, []);
  const pickReply = useCallback((token: number, ids: string[] | null) => { invoke("pick_reply", { token, ids }).finally(() => { launcher.current?.reset(); hide(); }); }, [hide]);

  // Live views: a push for the level on top lands in place, a trigger re-asks it, and the shell hears which view is on top (views.rs).
  const viewOpen = useLiveViews(launcher);

  // The core's confirm card (a `pal://run` or `pal://install` link): the answer goes back by token.
  const [ask, setAsk] = useState<Ask | null>(null);
  useEffect(() => {
    const un = listen<Ask | null>("pal://confirm", (e) => setAsk(e.payload));
    return () => {
      un.then((f) => f());
    };
  }, []);
  const answer = (ok: boolean) => {
    if (ask) emit("pal://confirm/reply", { token: ask.token, ok });
    setAsk(null);
    launcher.current?.focus();
  };
  // Over the panel, so the scrim and the card sit where the Launcher's own confirm does.
  const panel = document.querySelector(".pal-panel");

  // The welcome marker goes; the core puts the rows back and bumps the index.
  const welcome = useCallback(() => invoke("welcome_reset"), []);
  // "Copy deep link": the core hides the panel, copies with the bundle's scheme, and says so in the HUD.
  const link = useCallback((link: string) => invoke("link_copy", { link }), []);

  return (
    <>
      <Launcher ref={launcher} sources={sources} search={search} inline={inline} fallback={fallback} lateFallback={lateFallback} suggest={now} history={history} dialog={inPhoneApp() ? undefined : dialog} prefs={prefs} detail={detail} view={view} version={version} mark={mark} onHide={escaped} onPick={pick} onSettings={() => invoke("settings_open")} onRefresh={refresh} onWelcome={welcome} onLink={link} onForget={forget} onPickReply={pickReply} onViewOpen={viewOpen} surface={surface} onCompact={() => invoke("settings_set", { key: "general.compact", value: !prefs.compact }).catch(() => {})} onPanelMode={(palette, mode) => invoke<PanelMode>("panel_mode", { palette, mode })} onPanelFit={panelFit} onHoldDrawn={() => invoke("panel_reveal").catch(() => {})} glance={text ? undefined : glance} pins={inPhoneApp() ? PINS : undefined} dock={remote?.dock} onGlance={remote?.onGlance ?? glanceOpen} missing={missingInfo} onInstallMissing={installMissing} onOpened={entered} asking={!!ask} touch={remote?.touch} narrow={remote?.narrow} onLayers={remote?.onLayers} />
      {panel && createPortal(<Presence show={!!ask}>{ask && <Confirm title={ask.title} message={ask.message} action={ask.ok} onConfirm={() => answer(true)} onCancel={() => answer(false)} />}</Presence>, panel)}
    </>
  );
}
