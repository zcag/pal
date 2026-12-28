import { expect, test } from "vitest";
import { appHits, namedBy, phoneLink } from "../phone";
import { phoneLink as pairLink } from "../ui/SettingsRemote";

test("a phone's apps are found by the start of a word or their initials, the opened ones first", () => {
  expect(["Google Maps", "İlk Yardım", "YouTube Music"].map((n, i) => namedBy(n, ["map", "ilk ya", "ym"][i]))).toEqual([true, true, true]);
  expect(namedBy("Calendar", "end")).toBe(false);
  const apps = [{ id: "a", name: "Maps" }, { id: "b", name: "Mail" }, { id: "c", name: "Clock" }];
  expect(appHits(apps, "ma", { b: 2 }).map((h) => h.item.id)).toEqual(["b", "a"]);
});

test("a pal:// link opens the page's own places, and one that acts is the machine's", () => {
  expect(phoneLink("pal://open/weather/forecast?q=rome")).toEqual({ open: "weather/forecast", query: "rome", filter: undefined });
  expect(phoneLink("pal://bar/gmail@work/unread")).toEqual({ bar: "gmail@work/unread" });
  expect(phoneLink("pal://settings/general?anchor=general%3Aremote")).toEqual({ settings: "settings=&page=general&anchor=general%3Aremote" });
  for (const l of ["pal://run/a/b/c", "pal://bar/a/b?action=x", "pal://install/x", "https://pal.example"]) expect(phoneLink(l)).toEqual({ elsewhere: true });
});

test("the code names the private authority only where there is one to check", () => {
  const app = { version: null, ca: "ab" };
  expect(pairLink({ url: "https://pal.example", token: "t", app })).toBe("https://pal.example/app#ca=ab&token=t");
  expect(pairLink({ url: "http://box:7373", token: "t", app })).toBe("http://box:7373/app#token=t");
});
