/**
 * A page left open keeps the pal it loaded with. Once pal has been updated,
 * the page is loaded again while nobody looks at it: only after it was away
 * for a while (a file picker or a glance at another app is not away), and
 * never with something typed, something playing or pal itself open. The
 * page may keep it from happening (`pal-update`, cancelable).
 */
const AWAY = 5 * 60_000;
const FIELDS = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"], input[type="number"], input[type="password"], [contenteditable=""], [contenteditable="true"]';

const filled = (el: Element) => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value !== el.defaultValue : !!el.textContent?.trim());
const inUse = () => [...document.querySelectorAll(FIELDS)].some(filled) || [...document.querySelectorAll<HTMLMediaElement>("audio, video")].some((m) => !m.paused && !m.muted);

/** `build`: what pal is now; `loaded`: what it was when the page loaded; `busy`: pal has something open. */
export function followUpdates(loaded: string, build: () => Promise<string | undefined>, busy: () => boolean, reload = () => location.reload()) {
  let since = 0, timer = 0;
  const look = async () => {
    const now = await build().catch(() => undefined);
    if (!now || now === loaded || busy() || inUse()) return;
    if (dispatchEvent(new CustomEvent("pal-update", { cancelable: true }))) reload();
  };
  const turned = () => {
    clearTimeout(timer);
    if (document.visibilityState === "hidden") {
      since = Date.now();
      timer = window.setTimeout(look, AWAY);
    } else if (since) {
      // A phone stops a hidden page's timers, so the look may only come as the page does.
      if (Date.now() - since >= AWAY) void look();
      since = 0;
    }
  };
  document.addEventListener("visibilitychange", turned);
  turned();
}
