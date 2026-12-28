/**
 * A text selected or shared on the phone (docs/android.md): while pal has
 * one, the empty root is what can be done with it. The palettes that work
 * on a text (`text` in the manifest) answer with their results, then the
 * same rows a query that matched nothing gets, then the phone's own.
 */
import { useCallback, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { sourceKey, toLiveHits, type SourceInfo, type WireItem } from "./items";
import { PHONE_APPS } from "./phone";
import type { Hit } from "./ui";
import type { Action, Item } from "./ui/types";

/** `editable`: what replaces it goes back where it was selected. */
export type PhoneText = { text: string; editable: boolean };

/** Rows a text palette may give, and how much of a text the root's own rows are asked with. */
const EACH = 4, QUERY = 500;

/** A row's actions with the one this text wants first: its Paste puts the result in place of the selection, and means nothing where that can't be. */
export function forText(actions: Action[] | undefined, editable: boolean): Action[] | undefined {
  const paste = actions?.find((a) => a.id === "paste");
  if (!actions || !paste) return actions;
  const rest = actions.filter((a) => a !== paste);
  return editable ? [{ ...paste, title: "Replace" }, ...rest] : rest;
}

const own = (id: string, name: string, icon: string): Hit => ({ item: { id, name, palette: PHONE_APPS, group: "This text", icon: { kind: "glyph", value: icon }, actions: [{ id: "open", title: name }] } });

/** The rows for `text`; each palette's land as they come, in the palettes' order, and `landed` lists again. */
export function useTextHits(text: PhoneText | null | undefined, sources: SourceInfo[], fallback: (q: string) => Promise<Hit[]>, landed: () => void) {
  const parts = useRef<Hit[][]>([]);
  const palettes = sources.filter((s) => s.text).map(sourceKey).join();
  const infos = useRef(sources);
  infos.current = sources;
  useEffect(() => {
    parts.current = [];
    if (!text || !infos.current.length) return;
    let live = true;
    const tools = infos.current.filter((s) => s.text);
    const land = (i: number, hits: Hit[]) => { if (!live) return; parts.current[i] = hits; landed(); };
    parts.current = [...tools.map(() => []), [...(text.editable ? [] : [own("copy", "Copy", "\u{f018f}")]), own("copy-there", "Copy on the computer", "\u{f0379}"), own("search", "Search pal for it", "\u{f0349}")], []];
    landed();
    tools.forEach((s, i) => {
      const source = { extension: s.extension, palette: s.palette };
      invoke<{ items: WireItem[] }>("host_request", { method: "list", params: { ...source, query: text.text } })
        .then((r) => land(i, toLiveHits(source, r.items, s).filter((h) => h.item.actions?.length !== 0).slice(0, EACH).map((h) => ({ item: { ...h.item, group: s.title, actions: forText(h.item.actions, text.editable) } }))), () => {});
    });
    const q = text.text.replace(/\s+/g, " ").slice(0, QUERY);
    fallback(q).then((hits) => land(tools.length + 1, hits.map((h) => ({ ...h, item: { ...h.item, group: "Use it with" } }))), () => {});
    return () => { live = false; };
  }, [text, palettes, fallback, landed]);
  return useCallback(() => parts.current.flat(), []);
}

/** A phone text's own row, by its id; false for any other. */
export function pickTextRow(item: Item, text: PhoneText, on: { copy: (text: string) => void; search: (text: string) => void; run: (link: string) => void }): boolean {
  if (item.palette !== PHONE_APPS) return false;
  if (item.id === "copy") on.copy(text.text);
  else if (item.id === "search") on.search(text.text.replace(/\s+/g, " ").slice(0, 200));
  else if (item.id === "copy-there") on.run(`pal://copy?text=${encodeURIComponent(text.text)}`);
  else return false;
  return true;
}
