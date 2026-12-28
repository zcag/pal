import { useLayoutEffect, useRef, type ChangeEvent, type CSSProperties, type KeyboardEvent, type RefObject } from "react";
import { Icon } from "./Icon";
import { Kbd } from "./Kbd";
import { keepFocus } from "./keys";
import type { Arg, Filter, Icon as IconSpec, Shortcut } from "./types";

/** The focused row's typed arguments (`Item.args`), drawn after the query: a field each, `invalid` the required ones left empty on the last run, `firstRef` the first field (Tab from the query lands there), `onEscape` back to the query. */
export type SearchArgs = { fields: Arg[]; values: Record<string, string>; invalid: Set<string>; onChange: (id: string, value: string) => void; firstRef: RefObject<HTMLInputElement | HTMLSelectElement | null>; onEscape: () => void };

/** Keys inside an argument field: Escape goes back to the query; Enter, cmd+Enter, the up/down arrows and the launcher's cmd combos reach the page (they run the row, move the cursor, open the panel); everything else is the field's own (typing, Tab between fields, cmd+a/c/v/x, word deletes). */
const EDIT_COMBOS = new Set(["a", "c", "v", "x", "z", "Backspace", "ArrowLeft", "ArrowRight"]);
const onArgKey = (e: KeyboardEvent, onEscape: () => void) => {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onEscape(); return; }
  const cmd = e.metaKey || e.ctrlKey;
  if (e.key === "Enter" || e.key === "ArrowUp" || e.key === "ArrowDown" || (cmd && !EDIT_COMBOS.has(e.key))) return;
  e.stopPropagation();
};

export type SearchProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** Shown when a level is pushed: a back chevron and the level's title; without `onBack` (a bottom level with nothing under it) the title alone. */
  back?: { title: string; icon?: IconSpec; onBack?: () => void };
  filter?: Filter;
  /** The listbox (or grid) this input drives, for aria-controls / aria-activedescendant. */
  listId?: string;
  activeId?: string;
  /** What `listId` is; a Grid says "grid". */
  popup?: "listbox" | "grid";
  loading?: boolean;
  /** A level with nothing to search (a detail-only view): the input stays for focus, but takes no text and shows no caret. */
  readOnly?: boolean;
  /** A level with no input at all (a view level): this title stands where the input would, as a navigation title. */
  title?: string;
  /** Compact mode: the footer's primary action hint ("Open ↵") on the row's right side, since there is no footer; `onHint` runs it on a click. */
  hint?: { title: string; shortcut?: Shortcut };
  onHint?: () => void;
  /** A touch view with no buttons along the bottom: a "…" that opens its actions. */
  onMore?: () => void;
  /** Compact mode: the marked-rows count, where the footer would show it. */
  count?: number;
  /** The focused row's typed arguments, as fields after the query. */
  args?: SearchArgs;
};

export function Search({ value, onChange, placeholder = "Search…", inputRef, back, filter, listId, activeId, popup = "listbox", loading, readOnly, title, hint, onHint, onMore, count, args }: SearchProps) {
  return (
    <div className="pal-search" data-loading={loading || undefined} data-readonly={readOnly || undefined} aria-busy={loading || undefined}>
      {/* With no crumb (the root), the icon column over the rows holds a magnifier: the query still starts where the row titles do. */}
      {!back && !title && (
        <SearchMark input={inputRef} />
      )}
      {back && (back.onBack ? (
        <button type="button" className="pal-search__back" onClick={back.onBack} onMouseDown={keepFocus} aria-label={`Back from ${back.title}`} tabIndex={-1}>
          <span className="pal-search__chevron" aria-hidden>‹</span>
          {back.icon && <Icon icon={back.icon} size="sm" />}
          <span className="pal-search__crumb">{back.title}</span>
        </button>
      ) : (
        <span className="pal-search__back" data-static="" role="heading" aria-level={1}>
          {back.icon && <Icon icon={back.icon} size="sm" />}
          <span className="pal-search__crumb">{back.title}</span>
        </span>
      ))}
      {title !== undefined ? <span className="pal-search__title" role="heading" aria-level={1}>{title}</span> : <input
        ref={inputRef}
        className="pal-search__input"
        type="text"
        role="combobox"
        aria-expanded={!!listId}
        aria-haspopup={popup}
        aria-controls={listId}
        aria-activedescendant={activeId}
        aria-autocomplete="list"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="go"
        placeholder={placeholder}
        value={value}
        // Beside argument fields the query keeps its words whole ("Find a ti…" otherwise); the fields scroll instead.
        style={args ? { minWidth: `min(${Math.max(value.length, placeholder?.length ?? 0) + 1}ch, 45%)` } : undefined}
        readOnly={readOnly}
        onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
        onKeyDown={args ? (e) => { if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); args.firstRef.current?.focus({ preventScroll: true }); } } : undefined}
      />}
      {args && (
        <div className="pal-args" role="group" aria-label="Arguments" onKeyDown={(e) => onArgKey(e, args.onEscape)}>
          {args.fields.map((f, i) => {
            const common = { name: f.id, "aria-label": f.placeholder, "aria-invalid": args.invalid.has(f.id) || undefined, "aria-required": f.required || undefined, "data-invalid": args.invalid.has(f.id) ? "" : undefined, className: "pal-args__field", style: { "--min": `${Math.max(6, Math.min(16, f.placeholder.length + 3))}ch` } as CSSProperties };
            return f.kind === "select" ? (
              <select key={f.id} {...common} ref={i === 0 ? (args.firstRef as RefObject<HTMLSelectElement | null>) : undefined} value={args.values[f.id] ?? ""} onChange={(e) => args.onChange(f.id, e.target.value)}>
                {(f.options ?? []).map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
              </select>
            ) : (
              <input key={f.id} {...common} ref={i === 0 ? (args.firstRef as RefObject<HTMLInputElement | null>) : undefined} type={f.kind === "password" ? "password" : "text"} inputMode={f.kind === "number" ? "decimal" : undefined} placeholder={f.placeholder} value={args.values[f.id] ?? ""} onChange={(e) => args.onChange(f.id, e.target.value)} spellCheck={false} autoComplete="off" size={Math.max(6, Math.min(24, f.placeholder.length + 2))} />
            );
          })}
        </div>
      )}
      {/* The row's fields take the filter's place while they show: the filter is the palette's, back when the cursor leaves the row. */}
      {filter && !args && (
        <label className="pal-search__filter">
          <select value={filter.value} onChange={(e) => filter.onChange(e.target.value)} aria-label="Filter" tabIndex={-1}>
            {filter.options.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}
          </select>
          <span className="pal-search__chevron" aria-hidden>⌄</span>
        </label>
      )}
      {onMore && <button type="button" className="pal-row__more" aria-label="Actions" onClick={onMore}>{"\u{f01d8}"}</button>}
      {!!count && <span className="pal-footer__count pal-search__count" aria-live="polite">{count} selected</span>}
      {hint && (
        <button type="button" className="pal-footer__hint pal-search__hint" onClick={onHint} onMouseDown={keepFocus} tabIndex={-1}>
          {hint.title} <Kbd shortcut={hint.shortcut ?? "enter"} />
        </button>
      )}
    </div>
  );
}

/**
 * The root's magnifier: 0.7 of the query's font size (CSS), centred on the
 * middle of the query's lowercase letters rather than on the row, so it sits
 * with what is typed like one more letter. That middle is the baseline less
 * half the x-height, both from the query font's own metrics (a canvas
 * measure), read again when the fonts or the design change.
 */
function SearchMark({ input }: { input?: RefObject<HTMLInputElement | null> }) {
  const mark = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const m = mark.current, el = input?.current;
      if (!m || !el) return;
      const cs = getComputedStyle(el);
      const c = document.createElement("canvas").getContext("2d");
      if (!c) return;
      c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const t = c.measureText("x");
      // The text box is centred in the input: its baseline sits half the ascent-descent difference below the middle.
      const below = (t.fontBoundingBoxAscent - t.fontBoundingBoxDescent) / 2 - t.actualBoundingBoxAscent / 2;
      m.style.setProperty("--pal-mark-dy", `${below}px`);
    };
    place();
    document.fonts?.ready.then(place);
    const mo = new MutationObserver(place);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-design", "data-density"] });
    return () => mo.disconnect();
  }, [input]);
  return <svg ref={mark} className="pal-search__mark" viewBox="0 0 16 16" aria-hidden><circle cx="7" cy="7" r="4.6" /><path d="M10.4 10.4 14 14" /></svg>;
}
