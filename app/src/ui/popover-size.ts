/**
 * The bar popover's height for what it shows: the content's (a list's
 * virtual height, a view, a show, a form, an empty state) plus the chrome
 * (the search row and the footer), up to the window's maximum. BarPage.tsx
 * sizes the real popover window with it and the gallery's bar shots draw
 * theirs with it, so a store picture is the popover's real size.
 */
export const POPOVER_MAX_H = 720;
/** The popover's width, which a view's fixed widths are laid out against (the SDK's `POPOVER_W` is its content, less the padding). */
export const POPOVER_W = 420;
const CONTENT = ".pal-list__inner, .pal-view > .pal-view__stack, .pal-show, .pal-form-level, .pal-empty";

/** The search row and the footer as drawn: each design sizes them its own way, and a design may drop the footer while a row carries the keys. */
export const chromeOf = (root: HTMLElement): number => (root.querySelector<HTMLElement>(".pal-panel__search")?.offsetHeight ?? 0) + (root.querySelector<HTMLElement>(".pal-panel__footer")?.offsetHeight ?? 0);

export function popoverHeight(root: HTMLElement, chrome = chromeOf(root), max = POPOVER_MAX_H, touch = false): number {
  const inner = root.querySelector<HTMLElement>(CONTENT);
  // A page of the extension's own on a touch screen takes what room there is: the sheet stops at the screen.
  if (touch && root.querySelector(".pal-view__surface")) return max;
  const zoom = Number(getComputedStyle(inner?.parentElement ?? root).getPropertyValue("--pal-view-zoom")) || 1;
  const content = inner ? inner.scrollHeight * zoom + 16 : 120;
  return Math.min(max, chrome + content);
}
