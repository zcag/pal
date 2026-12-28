import { expect, test } from "vitest";
import { forText } from "../phone-text";
import type { SourceInfo } from "../items";
import { appHits, counted, homeHits, homeNow, namedBy, phoneLink } from "../phone";
import type { Hit } from "../ui";
import { phoneLink as pairLink } from "../ui/SettingsRemote";

test("a phone's apps are found by the start of a word or their initials, the opened ones first", () => {
  expect(["Google Maps", "İlk Yardım", "YouTube Music"].map((n, i) => namedBy(n, ["map", "ilk ya", "ym"][i]))).toEqual([true, true, true]);
  expect(namedBy("Calendar", "end")).toBe(false);
  const apps = [{ id: "a", name: "Maps" }, { id: "b", name: "Mail" }, { id: "c", name: "Clock" }];
  expect(appHits(apps, "ma", { b: 2 }).map((h) => h.item.id)).toEqual(["b", "a"]);
});

test("the phone's home is what the phone opens, and nothing of the machine's own", () => {
  const src = (extension: string, more = {}) => ({ extension, palette: extension, title: extension, live: false, input: false, ...more }) as SourceInfo;
  const hit = (palette: string, id: string, group?: string): Hit => ({ item: { id, name: id, palette, group } });
  const sources = [src("apps"), src("clip", { suggest: true }), src("agenda", { suggest: true, lazy: true }), src("sky"), src("mail", { lazy: true })];
  const root = [hit("apps/apps", "browser", "Frequent"), hit("pal/commands", "failed:x", "Needs attention"), ...sources.map((s) => hit("pal/palettes", `${s.extension}/${s.palette}`)), hit("apps/apps", "editor")];
  const home = (times = {}) => homeHits(root, sources, ["sky/now"], times, () => [{ id: "maps", name: "Maps" }]).map((h) => `${h.item.group ?? "-"}:${h.item.id}`);
  expect(home()).toEqual(["Needs attention:failed:x", "Suggested:agenda/agenda", "Suggested:sky/sky", "-:apps/apps", "-:clip/clip", "-:mail/mail"]);
  expect(home({ "mail/mail": 1, maps: 3, gone: 9 }).slice(1, 6)).toEqual(["Frequent:maps", "Frequent:mail/mail", "Suggested:agenda/agenda", "Suggested:sky/sky", "-:apps/apps"]);
  expect(homeNow([hit("clip/clip", "copied"), hit("agenda/agenda", "standup")], sources).map((h) => h.item.id)).toEqual(["standup"]);
  // A new habit passes an old one that has stopped.
  const habit = (times: Record<string, number>, id: string, n: number) => Array.from({ length: n }).reduce<Record<string, number>>((t) => counted(t, id), times);
  const now = habit(habit({}, "old", 30), "new", 20);
  expect(now.new).toBeGreaterThan(now.old);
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

test("a row picked for a selected text replaces it first; for a shared one it is not pasted", () => {
  const actions = [{ id: "copy", title: "Copy" }, { id: "paste", title: "Paste" }];
  expect(forText(actions, true)!.map((a) => a.title)).toEqual(["Replace", "Copy"]);
  expect(forText(actions, false)!.map((a) => a.title)).toEqual(["Copy"]);
  expect(forText([{ id: "open", title: "Open" }], true)!.map((a) => a.title)).toEqual(["Open"]);
});
