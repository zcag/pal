// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { hostLayers } from "../../../web/src/layers";

describe("pal's layers in a host page's history", () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("adds an entry per layer keeping the page's state, back closes one, a layer closed otherwise walks its entry back", () => {
    vi.useFakeTimers();
    const stack: unknown[] = [{ page: "inbox" }];
    vi.spyOn(history, "state", "get").mockImplementation(() => stack.at(-1));
    vi.spyOn(history, "pushState").mockImplementation((s) => { stack.push(s); });
    const go = (n: number) => { stack.splice(stack.length + n); dispatchEvent(new PopStateEvent("popstate")); };
    vi.spyOn(history, "go").mockImplementation((n) => go(n ?? 0));
    const onBack = vi.fn();
    const layers = hostLayers(onBack);
    layers.sync(2);
    expect(stack).toEqual([{ page: "inbox" }, { page: "inbox", pal: 1 }, { page: "inbox", pal: 2 }]);
    go(-1);
    expect(onBack).toHaveBeenCalledTimes(1);
    layers.sync(1);
    layers.sync(0);
    vi.runAllTimers();
    expect(stack).toEqual([{ page: "inbox" }]);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
