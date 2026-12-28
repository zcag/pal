import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type WheelEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import App, { type AppRemote, type EmbedHandle } from "./App";
import { embedOf, emitHost, passOn, picked, toHost } from "./embed";
import { useEmbedShell } from "./embed-shell";
import HudPage from "./HudPage";
import LargePage from "./LargePage";
import { about, inPhoneApp, onApp, phoneLink, shareLook, tell, type AppUpdate } from "./phone";
import { NARROW, raise } from "./remote";
import { historyLayers } from "./remote-history";
import { isSheetMessage, sheetSrc, type SheetMessage } from "./sheet";
import { hostLook, schemeInForce } from "./theme";
import { Presence } from "./ui";
import { bySide, hiddenKeys, type Side } from "./bar-sides";
import { MenubarItem, defaultLook, shapeItem, type BarLook, type BarStripItem } from "./ui/BarStrip";
import { partsOf } from "./ui/bar-model";
import { pullDown, type Pull } from "../../web/src/pull";
import { touchFirst, useMedia, usePress } from "./ui/touch";
import { POPOVER_W } from "./ui/popover-size";
import { ItemPicker, pickerHeight } from "./embed-picker";

/** `bar_web_items` and `pal://bar/strip`: the bar's items as the web target draws them, in order, each with its configured `position`; `all`, every item by key and title. */
export type WebStrip = { items: { key: string; item: BarStripItem; look?: Partial<BarLook>; position?: string }[]; all?: { key: string; title: string }[] };

const SIDES: Side[] = ["left", "center", "right"];
const NONE: { key: string; title: string }[] = [];

/** The scheme the tokens are drawn in, followed as the theme pin or the OS flips. */
function useScheme(): "light" | "dark" {
  const [scheme, setScheme] = useState(() => schemeInForce());
  useEffect(() => {
    const read = () => setScheme(schemeInForce());
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const mq = matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", read);
    return () => { mo.disconnect(); mq.removeEventListener("change", read); };
  }, []);
  return scheme;
}

/** The strip's items: asked once, then every `pal://bar/strip`; none while the command is not there, or the page draws no strip. */
function useStrip(on: boolean): WebStrip {
  const [strip, setStrip] = useState<WebStrip>({ items: [] });
  useEffect(() => {
    if (!on) return;
    invoke<WebStrip>("bar_web_items").then((s) => setStrip(s ?? { items: [] }), () => setStrip({ items: [] }));
    const un = listen<WebStrip>("pal://bar/strip", (e) => setStrip(e.payload ?? { items: [] }));
    return () => { un.then((f) => f()); };
  }, [on]);
  return strip;
}

/**
 * How much a sheet's frame is drawn down: a popover is laid out for its
 * 420 px (views measure against `POPOVER_W`), so a card narrower than that
 * (a phone) draws the popover at its own width, scaled to fit.
 */
function useSheetScale() {
  const [room, setRoom] = useState(POPOVER_W);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    ro.current?.disconnect();
    if (!el) return;
    ro.current = new ResizeObserver(() => setRoom(el.clientWidth));
    ro.current.observe(el);
  }, []);
  return { ref, scale: Math.min(1, room / POPOVER_W) };
}

/**
 * The card a finger pulls down to close: `ref` on the card, `pull` for a
 * frame in it whose content was pulled (sheet.ts). The distance is
 * `--pal-pull` on the sheet, over whatever the card's own motion does.
 */
function usePull(on: boolean, close: () => void) {
  const card = useRef<HTMLElement | null>(null), off = useRef<(() => void) | null>(null);
  const pull = useMemo<Pull>(() => ({
    onPull: (dy) => {
      const el = card.current, sheet = el?.parentElement;
      if (!el || !sheet) return;
      sheet.dataset.pulling = "";
      sheet.style.setProperty("--pal-pull", `${dy}px`);
      sheet.style.setProperty("--pal-pull-left", String(Math.max(0, 1 - dy / el.offsetHeight)));
    },
    onDone: (gone) => {
      const sheet = card.current?.parentElement;
      delete sheet?.dataset.pulling;
      if (gone) return close();
      sheet?.style.removeProperty("--pal-pull");
      sheet?.style.removeProperty("--pal-pull-left");
    },
  }), [close]);
  const ref = useCallback((el: HTMLElement | null) => {
    off.current?.();
    off.current = el && on ? pullDown(el, pull) : null;
    if (el) card.current = el;
  }, [on, pull]);
  return { ref, pull };
}

/** The page's height as the keyboard leaves it: iOS keeps the layout viewport and shrinks only the visual one. */
function useViewportHeight() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const set = () => document.documentElement.style.setProperty("--pal-remote-vh", `${vv.height}px`);
    set();
    vv.addEventListener("resize", set);
    return () => vv.removeEventListener("resize", set);
  }, []);
}

/** After this long out of sight the Android app starts over at the root, as the panel does on the machine. */
const START_OVER_MS = 90_000;

/** The Android app around the page (phone.ts): the links and searches it hands over, its update, its colours. */
function usePhoneApp(app: { current: EmbedHandle | null }, close: () => void, sheet: (key: string) => void): AppUpdate | null {
  const [update, setUpdate] = useState<AppUpdate | null>(() => about()?.update ?? null);
  useEffect(() => {
    if (embed || !inPhoneApp()) return;
    history.replaceState(null, ""); // a reloaded page has no layers, whatever its entry says
    let left = 0;
    const home = () => { close(); app.current?.reset(); };
    const away = () => {
      if (document.hidden) left = Date.now();
      else if (left && Date.now() - left > START_OVER_MS) home();
    };
    document.addEventListener("visibilitychange", away);
    const offs = [
      shareLook(),
      onApp("update", setUpdate),
      onApp("search", ({ text }) => { home(); if (text) app.current?.type(text); app.current?.focus(); tell("keyboard"); }),
      onApp("link", (link) => {
        const to = phoneLink(link);
        if ("elsewhere" in to) return raise("pal://hud", { text: "That link works on the machine pal runs on" });
        if ("settings" in to) { location.search = to.settings; return; }
        home();
        if ("bar" in to) return sheet(to.bar);
        if (to.open) app.current?.open(to.open);
        if (to.query) app.current?.type(to.query);
        if (to.filter) app.current?.filter(to.filter);
      }),
    ];
    return () => { document.removeEventListener("visibilitychange", away); for (const off of offs) off(); };
  }, [app, close, sheet]);
  return update;
}

/** pal's mark (public/icon.svg), the strip's way to the panel. */
const MARK = <svg viewBox="0 0 18 18" aria-hidden><rect x="3.5" y="2.5" width="4" height="13" rx="2" className="pal-remote__mark" /><rect x="9.5" y="7.25" width="6" height="3.5" rx="1.75" /></svg>;
const SLIDERS = <svg viewBox="0 0 18 18" aria-hidden><path d="M3 5h12M3 9h12M3 13h12" /><circle cx="6.5" cy="5" r="1.6" /><circle cx="11.5" cy="9" r="1.6" /><circle cx="7.5" cy="13" r="1.6" /></svg>;

/**
 * A remote page's home (docs/design/remote.md, "The page on a phone"): the
 * bar's items as a strip along the top, the panel under it, always up and
 * never hidden, and the HUD and Large Type over it. A bar item opens as a
 * sheet (sheet.ts). Every layer (a level, the actions, a sheet) is a history
 * entry, so the browser's back pops one.
 *
 * Framed by another site (`?embed=`, embed.ts) it is the panel alone or the
 * strip alone, with no Settings and no history of its own, and tells its
 * host what happens (embed-shell.ts).
 */
const embed = embedOf(location.search);
const strip = embed?.kind !== "panel", panel = embed?.kind !== "bar";

export default function RemoteShell() {
  const scheme = useScheme();
  const { items, all = NONE } = useStrip(strip);
  const [hidden, setHidden] = useState(() => hiddenKeys(new URLSearchParams(location.search).get("hide")));
  const onHide = useCallback((keys: string[]) => setHidden(new Set(keys)), []);
  useViewportHeight();
  const touch = useMemo(touchFirst, []);
  const narrow = useMedia(NARROW);
  const app = useRef<EmbedHandle>(null);
  const [sheet, setSheet] = useState<{ key: string; x: number; title: string; line?: number; segment?: string } | null>(null);
  const [frameHeight, setHeight] = useState<number | null>(null);
  const fit = useSheetScale();
  const scale = touch ? 1 : fit.scale;
  const height = frameHeight === null ? null : frameHeight * scale;
  const [panelLayers, setPanelLayers] = useState(0), [sheetLayers, setSheetLayers] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);

  const onLook = useCallback(() => frame.current?.contentWindow?.postMessage({ pal: "sheet", look: hostLook } satisfies SheetMessage, location.origin), []);

  /** The strip's item picker (an embed's, embed-picker.tsx), open under `x`. */
  const [picking, setPicking] = useState<number | null>(null);
  const close = useCallback(() => { setSheet(null); setPicking(null); }, []);
  const dropped = !!sheet || picking !== null;
  /** One layer off the top: what the sheet has open, the sheet, the panel's. */
  const inSheet = useRef(0);
  inSheet.current = sheet ? sheetLayers : 0;
  const isDropped = useRef(false);
  isDropped.current = dropped;
  const back = useCallback(() => {
    if (inSheet.current) frame.current?.contentWindow?.postMessage({ pal: "sheet", back: true } satisfies SheetMessage, location.origin);
    else if (isDropped.current) close();
    else app.current?.back();
  }, [close]);
  /** On a phone a strip's popover is a sheet from the screen's bottom, so the host gives the frame the whole screen until it has gone. */
  const full = embed?.kind === "bar" && touch && narrow;
  const [up, setUp] = useState(false);
  useEffect(() => { if (dropped) setUp(true); }, [dropped]);
  const exited = () => { if (!isDropped.current) setUp(false); };
  const card = usePull(touch, close), picker = usePull(touch, close);
  const bar = useRef<HTMLDivElement>(null);
  usePress(bar, ".pal-remote__strip", embed?.kind === "bar" ? (_el, x) => { setSheet(null); setPicking(x); } : undefined);
  const pick = (key: string) => {
    const next = new Set(hidden);
    if (!next.delete(key)) next.add(key);
    setHidden(next);
    emitHost("bar-hide", { keys: [...next] });
  };
  /** A glance card: its item's sheet (or the sheet of one of its lines), placed under the item on the strip when it is there. */
  const glance = useCallback((key: string, line?: number) => {
    const item = document.querySelector<HTMLElement>(`.pal-remote__item[data-key="${CSS.escape(key)}"]`), r = item?.getBoundingClientRect();
    setSheet({ key, line, x: r ? r.left + r.width / 2 : window.innerWidth / 2, title: item?.getAttribute("aria-label") ?? key });
  }, []);
  const update = usePhoneApp(app, close, glance);
  const history = useMemo(() => embed ? { sync() {}, popped: () => false } : historyLayers({ push: () => window.history.pushState({ pal: true }, ""), go: (n) => window.history.go(n) }), []);
  useEffect(() => { history.sync(panelLayers + (sheet ? 1 + sheetLayers : 0)); }, [history, panelLayers, sheet, sheetLayers]);
  useEffect(() => {
    const pop = () => { if (history.popped()) back(); };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [history, back]);
  useEffect(() => {
    if (!embed?.sheet || !touch) return;
    return pullDown(document.documentElement, { onPull: (pull) => toHost({ pal: "embed", pull }), onDone: (pulled) => toHost({ pal: "embed", pulled }) });
  }, [touch]);

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== location.origin || !isSheetMessage(e.data)) return;
      const m = e.data;
      if ("size" in m) setHeight(m.size);
      else if ("hide" in m) close();
      else if ("layers" in m) setSheetLayers(m.layers);
      else if ("pull" in m) card.pull.onPull(m.pull);
      else if ("pulled" in m) card.pull.onDone(m.pulled);
      else if ("ask" in m) onLook();
      else if ("back" in m || "look" in m) return;
      else if ("embed" in m) { if (embed) toHost(m.embed); }
      else raise(m.event, m.payload);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [close, onLook, card.pull]);
  useEffect(() => { setSheetLayers(0); if (!sheet) setHeight(null); }, [sheet]);
  const scaled = scale < 1 ? { width: POPOVER_W, height: `${100 / scale}%`, transform: `scale(${scale})`, transformOrigin: "0 0" } : undefined;
  useEffect(() => {
    if (!dropped) {
      if (embed?.kind !== "bar") return;
      const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); emitHost("dismiss", { reason: "escape" }); } };
      window.addEventListener("keydown", esc);
      return () => window.removeEventListener("keydown", esc);
    }
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); close(); } };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [dropped, close]);

  useEmbedShell(embed, { app, sheet, height, picker: picking === null ? null : pickerHeight(all.length, touch), close, back, full: full && (dropped || up), layers: embed?.kind === "bar" ? (dropped ? 1 + (sheet ? sheetLayers : 0) : 0) : panelLayers, scheme, onHide, onLook, all });
  const remote = useMemo<AppRemote>(() => ({ touch, narrow, onGlance: glance, onLayers: setPanelLayers, handle: app, home: embed?.palette, onPick: embed ? (item, action) => emitHost("pick", picked(item, action)) : undefined, onDismiss: embed ? (reason) => emitHost("dismiss", { reason }) : undefined }), [touch, narrow, glance]);
  /** A mouse wheel scrolls a strip wider than the page sideways, as a trackpad does. */
  const sideways = (e: WheelEvent<HTMLDivElement>) => { if (!e.deltaX && e.deltaY) e.currentTarget.scrollLeft += e.deltaY; };
  const shaped = bySide(items.filter((it) => !hidden.has(it.key)).map((it) => { const look = { ...defaultLook, ...it.look }; return { key: it.key, look, position: it.position, item: shapeItem(it.item, look) }; }).filter((it) => !it.item.hidden));

  return (
    <div className="pal-remote" data-sheet={sheet ? "" : undefined} data-full={full || undefined}>
      {strip && <header className="pal-remote__top" ref={bar}>
        {embed?.opener && touch && <button type="button" className="pal-remote__opener" aria-label="Open pal" onClick={() => { close(); emitHost("toggle", {}); }}>{MARK}</button>}
        <div className="g-bar pal-remote__strip" data-theme={scheme} role="toolbar" aria-label="Bar items" onWheel={sideways} onContextMenu={embed?.kind === "bar" ? (e) => { e.preventDefault(); setSheet(null); setPicking(e.clientX); } : undefined}>
          <div className="g-mb pal-remote__items">
            {/* A pictured item is a button per part, as the menu bar draws it (`Draw::parts`): a segment's opens the sheet on that segment. */}
            {SIDES.map((side) => <div key={side} className="pal-remote__side" data-side={side}>{shaped[side].flatMap(({ key, look, item }) => partsOf(item).map((part, i) => {
              const segment = part === item ? undefined : item.segments?.[i - (partsOf(item).length - (item.segments?.length ?? 0))]?.id;
              const open = sheet?.key === key && sheet.segment === segment;
              return (
                <button
                  key={`${key}#${segment ?? ""}`}
                  type="button"
                  className="pal-remote__item"
                  data-key={key}
                  data-open={open || undefined}
                  aria-label={part.title || part.tooltip || item.tooltip || key}
                  onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPicking(null); setSheet(open ? null : { key, segment, x: r.left + r.width / 2, title: item.title || item.tooltip || key }); }}
                >
                  <MenubarItem item={part} look={look} dark={scheme === "dark"} />
                </button>
              );
            }))}</div>)}
          </div>
        </div>
        {update?.state === "ready" && <button type="button" className="pal-remote__update" onClick={() => { tell("haptic", "confirm"); tell("installUpdate"); }}>Update</button>}
        <span className="pal-remote__link" aria-hidden title="Reconnecting to pal" />
        {!embed && <a className="pal-remote__settings" href="?settings" aria-label="Settings" title="Settings">{SLIDERS}</a>}
      </header>}
      {panel && <main className="pal-remote__main">
        <App remote={remote} />
      </main>}
      <Presence show={!!sheet} dur="base" onExited={exited}>
        {sheet && (
          <div className="pal-remote-sheet" style={{ "--pal-sheet-x": `${sheet.x}px` } as CSSProperties}>
            <div className="pal-remote-sheet__scrim" onClick={close} aria-hidden />
            <div ref={(el) => { fit.ref(el); card.ref(el); }} className="pal-remote-sheet__card" role="dialog" aria-label={sheet.title} data-sized={height !== null || undefined} style={height !== null ? ({ "--pal-sheet-h": `${height}px` } as CSSProperties) : undefined}>
              <iframe ref={frame} key={`${sheet.key}:${sheet.line}:${sheet.segment ?? ""}`} className="pal-remote-sheet__frame" src={sheetSrc(sheet.key, sheet.line, sheet.segment) + (embed ? passOn(location.search) : "")} title={sheet.title} allow="clipboard-write" style={scaled} />
            </div>
          </div>
        )}
      </Presence>
      <Presence show={picking !== null} dur="base" onExited={exited}>
        {picking !== null && (
          <div className="pal-remote-sheet" style={{ "--pal-sheet-x": `${picking}px` } as CSSProperties}>
            <div className="pal-remote-sheet__scrim" onClick={close} aria-hidden />
            <div ref={picker.ref} className="pal-remote-sheet__card" role="dialog" aria-label="Items shown here" data-sized style={{ "--pal-sheet-h": `${pickerHeight(all.length, touch)}px` } as CSSProperties}>
              <ItemPicker all={all} hidden={hidden} onFlip={pick} touch={touch} />
            </div>
          </div>
        )}
      </Presence>
      {panel && <HudPage />}
      {panel && <LargePage />}
    </div>
  );
}
