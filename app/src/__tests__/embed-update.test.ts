// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { followUpdates } from "../../../web/src/update";

const MIN = 60_000;

describe("a page left open while pal was updated", () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML = ""; });

  it("loads again once it was away for a while, not with text typed, pal open, or the page's own no", async () => {
    vi.useFakeTimers();
    let state: DocumentVisibilityState = "visible", now = "1", busy = false;
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state);
    const reload = vi.fn();
    followUpdates("1", async () => now, () => busy, reload);
    const away = async (ms: number) => {
      state = "hidden"; document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(ms);
      state = "visible"; document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
      const n = reload.mock.calls.length; reload.mockClear();
      return n > 0;
    };
    expect(await away(6 * MIN), "same pal").toBe(false);
    now = "2";
    expect(await away(MIN), "a file picker").toBe(false);
    document.body.innerHTML = "<textarea></textarea>";
    const field = document.querySelector("textarea")!;
    field.value = "half a thought";
    expect(await away(6 * MIN), "text typed").toBe(false);
    field.value = "";
    busy = true;
    expect(await away(6 * MIN), "pal open").toBe(false);
    busy = false;
    addEventListener("pal-update", (e) => e.preventDefault(), { once: true });
    state = "hidden"; document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(reload, "the page said no").not.toHaveBeenCalled();
    expect(await away(6 * MIN)).toBe(true);
    // A phone stops the hidden page's timers: the look comes as the page does.
    state = "hidden"; document.dispatchEvent(new Event("visibilitychange"));
    vi.setSystemTime(Date.now() + 60 * MIN);
    state = "visible"; document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
