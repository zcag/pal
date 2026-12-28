import { useEffect, useRef, useState, type RefObject } from "react";
import { tell } from "../phone";
import { isRemote } from "../remote";

/** A remote page on a touch screen (its main pointer a finger): rows take long presses and carry an actions button, and nothing raises the keyboard unasked. Never inside the app. */
export const touchFirst = () => isRemote() && typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/** Whether the media query matches, followed as it changes. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia(query);
    const read = () => setOn(mq.matches);
    read();
    mq.addEventListener("change", read);
    return () => mq.removeEventListener("change", read);
  }, [query]);
  return on;
}

/** Whether a field may take focus on its own: with a keyboard at hand, not where it would raise a phone's. */
export const typesFirst = () => !touchFirst();

/** How long a finger rests on a row before it is a long press, and how far it may drift meanwhile. */
export const LONG_PRESS_MS = 450, LONG_PRESS_SLOP = 10;

/** The index a row's or tile's element id carries (`domId`: `<list>-<index>`). */
export const indexOfId = (id: string) => { const m = /-(\d+)$/.exec(id); return m ? Number(m[1]) : -1; };

/**
 * A long press on an element matching `selector` inside `root`, by a finger
 * or a pen: `onPress` with that element, a short buzz, and the click that
 * ends the touch swallowed so it does not run as well. The browser's own
 * long-press menu is kept off them meanwhile.
 */
export function usePress(root: RefObject<HTMLElement | null>, selector: string, onPress: ((el: HTMLElement, x: number) => void) | undefined) {
  const press = useRef(onPress);
  press.current = onPress;
  const on = !!onPress;
  useEffect(() => {
    const el = root.current;
    if (!el || !on) return;
    let timer = 0, x = 0, y = 0, fired = false;
    const cancel = () => { clearTimeout(timer); timer = 0; };
    const targetOf = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>(selector) : null);
    // The next touch, anywhere: the click a long press ends in does not always come.
    const next = () => { fired = false; };
    const down = (e: PointerEvent) => {
      const target = targetOf(e.target);
      if (e.pointerType === "mouse" || !target) return;
      x = e.clientX; y = e.clientY;
      cancel();
      timer = window.setTimeout(() => {
        timer = 0;
        fired = true;
        buzz();
        press.current?.(target, x);
      }, LONG_PRESS_MS);
    };
    const move = (e: PointerEvent) => { if (timer && Math.hypot(e.clientX - x, e.clientY - y) > LONG_PRESS_SLOP) cancel(); };
    const click = (e: MouseEvent) => { if (!fired) return; fired = false; e.preventDefault(); e.stopPropagation(); };
    const menu = (e: Event) => { if (targetOf(e.target)) e.preventDefault(); };
    document.addEventListener("pointerdown", next, true);
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", cancel);
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("scroll", cancel, true);
    document.addEventListener("click", click, true);
    el.addEventListener("contextmenu", menu);
    return () => {
      cancel();
      document.removeEventListener("pointerdown", next, true);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", cancel);
      el.removeEventListener("pointercancel", cancel);
      el.removeEventListener("scroll", cancel, true);
      document.removeEventListener("click", click, true);
      el.removeEventListener("contextmenu", menu);
    };
  }, [root, selector, on]);
}

/** A long press on a list's row or a grid's tile: `onPress` with its index. */
export function useLongPress(root: RefObject<HTMLElement | null>, onPress: ((index: number) => void) | undefined) {
  usePress(root, '[role="option"], [role="gridcell"]', onPress && ((el) => { const i = indexOfId(el.id); if (i >= 0) onPress(i); }));
}

/** A tick under the finger; a browser refuses it until the page has been touched. */
export const buzz = (ms = 8) => { if (tell("haptic", "tick")) return; try { navigator.vibrate?.(ms); } catch { /* no motor */ } };

/** How far a row is swiped before letting go runs it, the least distance a flick needs, and its speed (px/ms). */
const ARM = 88, FLICK_MIN = 36, FLICK = 0.55;
/** How long a swiped row stays out when no new tree takes it away. */
const SWIPE_HOLD = 1200;

/**
 * A row swiped sideways (`NodeBase.swipe`): it follows the finger over
 * what is under it, ticks when letting go would run that side, and then
 * flies out before `onSwipe`. `under` wears `data-side` and `data-armed`.
 * A side with nothing to run gives way only a little.
 */
export function useSwipe(row: RefObject<HTMLElement | null>, under: RefObject<HTMLElement | null>, sides: { left?: unknown; right?: unknown } | undefined, onSwipe: (side: "left" | "right") => void) {
  const settle = useRef<(() => void) | null>(null);
  const at = useRef({ sides, onSwipe });
  at.current = { sides, onSwipe };
  const on = !!sides;
  useEffect(() => {
    const el = row.current, bed = under.current;
    if (!el || !bed || !on) return;
    let from: { x: number; y: number; id: number } | null = null, moving = false, armed = false, x = 0, last = { x: 0, t: 0 }, speed = 0, gone = false, timer = 0;
    const sideOf = (dx: number) => (dx > 0 ? "right" : "left") as "left" | "right";
    const place = (dx: number, how = "none") => { el.style.transition = how; el.style.transform = dx ? `translateX(${dx}px)` : ""; };
    const rest = () => {
      gone = false; armed = false;
      place(0, "transform 200ms cubic-bezier(0.2, 0, 0, 1)");
      delete el.dataset.swiping; delete bed.dataset.armed;
      timer = window.setTimeout(() => { delete bed.dataset.side; }, 200);
    };
    settle.current = () => { if (gone) { clearTimeout(timer); rest(); } };
    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse" || gone) return;
      from = { x: e.clientX, y: e.clientY, id: e.pointerId };
      moving = false; armed = false; x = 0; speed = 0; last = { x: e.clientX, t: e.timeStamp };
    };
    const move = (e: PointerEvent) => {
      if (!from || e.pointerId !== from.id) return;
      const dx = e.clientX - from.x, dy = e.clientY - from.y;
      if (!moving) {
        if (Math.abs(dy) > LONG_PRESS_SLOP && Math.abs(dy) > Math.abs(dx)) { from = null; return; }
        if (Math.abs(dx) <= LONG_PRESS_SLOP) return;
        moving = true;
        clearTimeout(timer);
        el.setPointerCapture(e.pointerId);
        el.dataset.swiping = "";
      }
      if (e.timeStamp > last.t) speed = 0.4 * speed + 0.6 * ((e.clientX - last.x) / (e.timeStamp - last.t));
      last = { x: e.clientX, t: e.timeStamp };
      const side = sideOf(dx), can = !!at.current.sides?.[side];
      x = can ? dx : dx * 0.15;
      bed.dataset.side = side;
      const now = can && Math.abs(dx) > ARM;
      if (now !== armed) { armed = now; buzz(); if (now) bed.dataset.armed = ""; else delete bed.dataset.armed; }
      place(x);
    };
    const up = (e: PointerEvent) => {
      if (!from || e.pointerId !== from.id) return;
      from = null;
      if (!moving) return;
      // The click that ends the swipe is not a tap on the row.
      const click = (c: MouseEvent) => { c.preventDefault(); c.stopPropagation(); };
      document.addEventListener("click", click, { capture: true, once: true });
      setTimeout(() => document.removeEventListener("click", click, true), 60);
      const side = sideOf(x), can = !!at.current.sides?.[side];
      if (e.type !== "pointerup" || !can || !(armed || (Math.abs(x) > FLICK_MIN && Math.abs(speed) > FLICK && Math.sign(speed) === Math.sign(x)))) return rest();
      gone = true;
      bed.dataset.armed = "";
      place(Math.sign(x) * el.offsetWidth * 1.05, "transform 170ms ease-out");
      setTimeout(() => at.current.onSwipe(side), 150);
      timer = window.setTimeout(rest, SWIPE_HOLD);
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    return () => {
      clearTimeout(timer);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
  }, [row, under, on]);
  // The next tree is the answer to the swipe: a row still in it comes back.
  useEffect(() => settle.current?.(), [sides]);
}
