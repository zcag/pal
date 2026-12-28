/**
 * pal's layers over a host page (the panel, a popover, the levels in them)
 * as entries of the page's own history, one each, so a phone's back closes
 * the top one before it leaves the page. The entries carry the page's state
 * plus a mark (`pal`), so a router reading its state sees the page it was
 * on. Closing one some other way walks its entry back, a moment later and
 * only if the page has not gone elsewhere meanwhile (a pick that opened a
 * link in it): a leftover entry is skipped when back lands on it.
 */
const SETTLE = 250;

const markOf = () => Number((history.state as { pal?: unknown } | null)?.pal) || 0;

export function hostLayers(onBack: () => void) {
  let want = 0, have = 0, walking = false, timer = 0;
  const settle = () => {
    if (have <= want) return;
    const over = have - want, ours = markOf() === have;
    have = want;
    if (ours) { walking = true; history.go(-over); }
  };
  const popped = () => {
    if (walking) { walking = false; return; }
    const at = markOf();
    if (!have) { if (at) history.back(); return; }
    if (at >= have) return;
    have = at;
    clearTimeout(timer);
    for (; want > have; want--) onBack();
  };
  addEventListener("popstate", popped);
  return {
    sync(layers: number) {
      want = layers;
      clearTimeout(timer);
      for (; have < want; ) history.pushState({ ...(history.state as object | null), pal: ++have }, "");
      if (have > want) timer = window.setTimeout(settle, SETTLE);
    },
  };
}
