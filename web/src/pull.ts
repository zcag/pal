/**
 * A sheet pulled down by a finger, wherever it lands on it: the grip, a
 * header, or content already at its top (a scrolled list scrolls first).
 * `onPull` hears how far, `onDone` whether it was let go far or fast enough
 * to close. The distance is the screen's, since a frame inside the sheet
 * moves with it.
 */
const START = 3, FAR = 110, FLICK = 0.5;
const KEEPS = 'input, textarea, select, [contenteditable="true"], [role="slider"], [data-swiping]';

export type Pull = { onPull(dy: number): void; onDone(close: boolean): void };

/** Whether something between `t` and `root` is scrolled down, so the finger belongs to it. */
function scrolled(t: Element | null, root: Element): boolean {
  for (let el = t; el; el = el.parentElement) {
    if (el.scrollTop > 0) return true;
    if (el === root) return false;
  }
  return false;
}

export function pullDown(root: HTMLElement, { onPull, onDone }: Pull): () => void {
  let from: { x: number; y: number } | null = null, pulling = false, last = { y: 0, t: 0 }, speed = 0;
  const start = (e: TouchEvent) => {
    const t = e.target instanceof Element ? e.target : null, p = e.touches[0];
    from = e.touches.length > 1 || t?.closest(KEEPS) || scrolled(t, root) ? null : { x: p.screenX, y: p.screenY };
    pulling = false;
  };
  const move = (e: TouchEvent) => {
    if (!from) return;
    const p = e.touches[0], dx = p.screenX - from.x, dy = p.screenY - from.y;
    if (!pulling) {
      if (Math.hypot(dx, dy) < START) return;
      if (dy <= Math.abs(dx) || !e.cancelable) { from = null; return; }
      pulling = true;
      from = { x: p.screenX, y: p.screenY };
      last = { y: p.screenY, t: e.timeStamp };
      speed = 0;
    }
    e.preventDefault();
    if (e.timeStamp > last.t) speed = 0.4 * speed + 0.6 * ((p.screenY - last.y) / (e.timeStamp - last.t));
    last = { y: p.screenY, t: e.timeStamp };
    onPull(Math.max(0, p.screenY - from.y));
  };
  const end = (e: TouchEvent) => {
    if (!from || !pulling) { from = null; return; }
    const dy = last.y - from.y;
    from = null;
    pulling = false;
    onDone(e.type === "touchend" && (dy > FAR || (dy > 24 && speed > FLICK && e.timeStamp - last.t < 80)));
  };
  root.addEventListener("touchstart", start, { passive: true });
  root.addEventListener("touchmove", move, { passive: false });
  root.addEventListener("touchend", end);
  root.addEventListener("touchcancel", end);
  return () => {
    root.removeEventListener("touchstart", start);
    root.removeEventListener("touchmove", move);
    root.removeEventListener("touchend", end);
    root.removeEventListener("touchcancel", end);
  };
}
