/**
 * What RemoteShell does inside another site's page (docs/embed.md): the
 * host's calls run on the panel, `<pal-bar>`'s height (the strip, and an
 * open sheet under it) goes to the host, and so do HUD lines, copies, URL
 * opens and the sheet opening and closing.
 */
import { useEffect, useRef, type RefObject } from "react";
import { listen } from "@tauri-apps/api/event";
import type { EmbedHandle } from "./App";
import { emitHost, handOver, onHost, toHost, type Embed } from "./embed";
import { invoke } from "@tauri-apps/api/core";
import { askTheme, applyHostLook } from "./theme";

/** `<pal-bar>`'s strip (embed.css), where a sheet's card starts, the room under it for its shadow, and its height before it says. */
const STRIP_H = 26, TOUCH_STRIP_H = 34, SHEET_TOP = 30, SHEET_ROOM = 16, SHEET_H = 240;

/** `sheet`: the item whose popover is open; `dropped`: the height of the card open under the strip (a popover's, `null` while it has not said, or the item picker's). */
type Shell = { app: RefObject<EmbedHandle | null>; sheet: { key: string; title: string } | null; height: number | null; picker: number | null; close: () => void; back: () => void; touch: boolean; /** On a phone: the sheet is up, or on its way out, so the frame is the screen under the strip. */ full: boolean; /** What is open over the start. */ layers: number; scheme: "light" | "dark"; onHide: (keys: string[]) => void; /** The host's look changed (theme.ts `hostLook`), for the sheet's frame. */ onLook: () => void; all: { key: string; title: string }[] };

export function useEmbedShell(embed: Embed | null, { app, sheet, height, picker, close, back, touch, full, layers, scheme, onHide, onLook, all }: Shell) {
  const on = !!embed;
  useEffect(() => { if (on) toHost({ pal: "embed", scheme }); }, [on, scheme]);
  useEffect(() => {
    if (!on) return;
    handOver(toHost, location.search);
    const fwd = (event: string, large: boolean) => listen<{ text?: string }>(event, (e) => { if (e.payload?.text) emitHost("hud", large ? { text: e.payload.text, large } : { text: e.payload.text }); });
    const uns = [fwd("pal://hud", false), fwd("pal://large", true)];
    const off = onHost((m) => {
      if (m.call === "open") app.current?.open(m.palette);
      else if (m.call === "query") app.current?.type(m.text);
      else if (m.call === "close") close();
      else if (m.call === "back") back();
      else if (m.call === "inset") document.documentElement.style.setProperty("--pal-safe-b", `${m.bottom}px`);
      else if (m.call === "hide") onHide(m.keys);
      else if (m.call === "theme") askTheme(m.theme);
      else if (m.call === "tokens") { invoke<{ vars: Record<string, string>; warnings: string[] }>("theme_check", { tokens: m.tokens }).then((c) => { applyHostLook({ vars: c.vars, fonts: m.fonts ?? [] }); onLook(); if (c.warnings.length) toHost({ pal: "embed", warnings: c.warnings }); }, () => {}); }
      else app.current?.[m.call]();
    });
    return () => { off(); for (const un of uns) un.then((f) => f()); };
  }, [on, app, close, back, onHide, onLook]);

  useEffect(() => { if (on) toHost({ pal: "embed", layers }); }, [on, layers]);

  const told = useRef("");
  useEffect(() => {
    if (embed?.kind !== "bar" || !all.length) return;
    const now = JSON.stringify(all);
    if (now !== told.current) emitHost("bar-items", all);
    told.current = now;
  }, [embed, all]);

  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (embed?.kind !== "bar") return;
    const card = sheet ? (height ?? SHEET_H) : picker;
    const strip = touch ? TOUCH_STRIP_H : STRIP_H;
    toHost({ pal: "embed", size: card !== null ? SHEET_TOP + strip - STRIP_H + card + SHEET_ROOM : strip, strip, full });
    if (sheet && opened.current !== sheet.key) emitHost("bar-open", { key: sheet.key, title: sheet.title });
    else if (!sheet && opened.current) emitHost("bar-close", {});
    opened.current = sheet?.key ?? null;
  }, [embed, sheet, height, picker, touch, full]);

}
