import { forwardRef, useCallback, useImperativeHandle, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Row } from "./Row";
import { isMac, useCmdHeld } from "./keys";
import { domId, flatten, useHover, useMetrics, observeRect, ensureVisible, useZeroRectHeal } from "./virtual";
import { useLongPress } from "./touch";
import type { Item, Match } from "./types";

export type Hit = { item: Item; match?: Match };

/** What the key handler asks a list: rows per page, and tiles per row (1 for a list; a grid's follows its width). */
export type ListHandle = { pageSize(): number; columns(): number };

export type ListProps = {
  id: string;
  hits: Hit[];
  cursor: number;
  onCursor: (index: number) => void;
  onPick?: (index: number) => void;
  /** Whether the row is marked (`selection.ts`). */
  marked?: (item: Item) => boolean;
  /** A cmd+click (ctrl on Linux): mark or unmark the row instead of picking it. */
  onToggle?: (index: number) => void;
  /** A shift+click: mark the rows from the range's anchor to this one instead of picking it. */
  onRange?: (index: number) => void;
  /** Every row wears its number (1 to 9) whether or not cmd is held: the sidebar, where cmd+N is the pick. */
  ordinals?: boolean;
  /** The footer's keys for the cursor row (Row `hints`): shown there only when a design says so. */
  hints?: ReactNode;
  label?: string;
  /** A touch screen: the row's actions, from its button or a long press. */
  onMore?: (index: number) => void;
};

/** A click with the platform's primary modifier toggles a mark; any other picks. */
export const clickWithModifier = (e: { metaKey: boolean; ctrlKey: boolean }) => (isMac ? e.metaKey : e.ctrlKey);
/** What a click on a markable row or tile means (List, Grid, a view's `mark` node): toggle its mark, mark the range to it, or the plain click. */
export const clickIntent = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }): "toggle" | "range" | "click" => (clickWithModifier(e) ? "toggle" : e.shiftKey ? "range" : "click");
/** The click handler of row `i`: a mark's toggle or range where the level marks, else the pick. */
export const clickRow = (i: number, on: { onPick?: (i: number) => void; onToggle?: (i: number) => void; onRange?: (i: number) => void }) => (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) => {
  const how = on.onToggle ? clickIntent(e) : "click";
  if (how === "toggle") on.onToggle!(i);
  else if (how === "range" && on.onRange) on.onRange(i);
  else on.onPick?.(i);
};

/**
 * Virtualised list with section headers. Items are shown in the order given;
 * a `section` change starts a new header (see `groupBySection`). Headers
 * scroll with the rows, as in Raycast: a sticky one would sit over the
 * cursor row whenever the cursor is the first in its section.
 */
export const List = forwardRef<ListHandle, ListProps>(function List({ id, hits, cursor, onCursor, onPick, marked, onToggle, onRange, ordinals, hints, label, onMore }, ref) {
  const scroller = useRef<HTMLDivElement>(null);
  useLongPress(scroller, onMore);
  const metrics = useMetrics(scroller);
  const { rows, rowOf } = useMemo(() => flatten(hits.map((h) => h.item)), [hits]);
  const cmdHeld = useCmdHeld();
  const { hover, hovered } = useHover(cursor, onCursor);

  // The virtualiser caches sizes per key function: a new one when rows or sizes change drops the cache.
  const getItemKey = useCallback((i: number) => (rows[i].kind === "header" ? `h${i}` : i), [rows, metrics]);
  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    getItemKey,
    observeElementRect: observeRect,
    estimateSize: (i) => { const r = rows[i]; return r.kind === "header" ? metrics.header : r.items[0].hero ? metrics.hero : metrics.row; },
    overscan: 10,
    paddingStart: metrics.pad,
    paddingEnd: metrics.pad,
    scrollPaddingStart: metrics.pad,
    scrollPaddingEnd: metrics.pad,
  });

  useImperativeHandle(ref, () => ({ columns: () => 1, pageSize: () => Math.max(1, Math.floor((scroller.current?.clientHeight ?? 0) / metrics.row) - 1) }), [metrics.row]);

  // Keep the cursor in view when it moves or the rows change; `align: auto` is a no-op while it is already visible. A hover never scrolls.
  useLayoutEffect(() => {
    if (hovered()) return;
    const row = rowOf[cursor];
    if (row === undefined) return;
    virt.scrollToIndex(row, { align: "auto" });
    if (rows[row - 1]?.kind === "header") virt.scrollToIndex(row - 1, { align: "auto" });
    // The virtualiser's rect can be stale (a footer that appeared, a hidden spell): the DOM has the last word.
    requestAnimationFrame(() => ensureVisible(scroller.current, [domId(id, cursor)]));
  }, [cursor, rows, rowOf, virt, hovered, id]);

  // The cursor's box, for a design that draws one highlight gliding between rows (`--pal-cursor-glide`, ui.css); hidden otherwise.
  const items = virt.getVirtualItems(); // first: it brings `measurementsCache` up to date for this render's sizes
  useZeroRectHeal(virt, rows.length, items.length);
  const at = rowOf[cursor];
  const glide = at !== undefined ? virt.measurementsCache[at] : undefined;

  return (
    <div ref={scroller} className="pal-list" role="listbox" id={id} aria-label={label} aria-activedescendant={hits.length ? domId(id, cursor) : undefined}>
      <div className="pal-list__inner" style={{ height: virt.getTotalSize() }}>
        {glide && <div className="pal-list__cursor" aria-hidden style={{ transform: `translateY(${glide.start}px)`, height: glide.size }} />}
        {items.map((v) => {
          const row = rows[v.index];
          const style = { transform: `translateY(${v.start}px)` };
          if (row.kind === "header") {
            return (
              <div key={v.key} className="pal-section" role="presentation" style={style}>
                <span className="pal-section__title">{row.title}</span>
                <span className="pal-section__count">{row.count}</span>
              </div>
            );
          }
          const i = row.index;
          return (
            <Row
              key={v.key}
              id={domId(id, i)}
              item={row.items[0]}
              match={hits[i].match}
              active={i === cursor}
              style={style}
              ordinal={ordinals || cmdHeld ? i + 1 : undefined}
              marked={marked?.(row.items[0])}
              hints={i === cursor ? hints : undefined}
              maxAccessories={metrics.accMax}
              onHover={hover(i)}
              onClick={clickRow(i, { onPick, onToggle, onRange })}
              onMore={onMore && (() => onMore(i))}
            />
          );
        })}
      </div>
    </div>
  );
});
