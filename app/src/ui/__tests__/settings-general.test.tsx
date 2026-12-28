import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// Icon glyphs read `window` at import; no DOM is needed for markup checks.
vi.hoisted(() => { (globalThis as { window?: unknown }).window ??= globalThis; });
import { SettingsGeneral, generalIndex } from "../SettingsGeneral";
import type { ThemeFileStatus } from "../SettingsTheme";

const settingsThemeFile: ThemeFileStatus = { setting: "", diagnostics: [], dir: "~/.config/pal/themes", themes: [] };
import { permissionRows, type GeneralConfig } from "../SettingsTypes";
import { allGranted, nothingGranted } from "./settings-fixtures";

const general: GeneralConfig = { hotkeys: ["cmd+space"], theme: "system", design: "ink", launchAtLogin: false, menuBarIcon: true, position: "top", backspaceBack: true, popToRoot: "after 30s", checkUpdates: true, autoUpdate: true, usage: true };
const noop = () => {};
const page = (props: Partial<Parameters<typeof SettingsGeneral>[0]>) =>
  renderToStaticMarkup(<SettingsGeneral value={general} onChange={noop} file={{ path: "~/.config/pal/config.toml" }} {...props} />);

describe("SettingsGeneral shortcuts pointer", () => {
  it("shows the root hotkeys and the way to the Shortcuts page, where the recorders went", () => {
    const html = page({ onOpenShortcuts: noop });
    expect(html).toContain('aria-label="Shortcuts"');
    expect(html).toContain(">Open Shortcuts</button>");
    expect(html).not.toContain('aria-label="Presets"');
    expect(html).not.toContain("Record Shortcut");
    expect(generalIndex.find((e) => e.anchor === "general:shortcuts")?.label).toBe("Keyboard shortcuts");
    expect(generalIndex.some((e) => e.anchor === "general:hotkey")).toBe(false);
  });
  it("says when there is no hotkey", () => {
    expect(page({ value: { ...general, hotkeys: [] } })).toContain("No hotkey");
  });
});

describe("SettingsGeneral permissions", () => {
  it("is absent unless the platform reports permissions", () => {
    expect(page({})).not.toContain("Permissions");
  });
  it("lists every permission with its dot, a Grant button on the missing ones, and the first-launch switch", () => {
    const html = page({ permissions: nothingGranted, onRequestPermission: noop, onOpenOverview: noop });
    for (const t of ["Accessibility", "Calendars", "Full Disk Access", "Input Monitoring", "Location"]) expect(html).toContain(`<span class="pal-permission__title">${t}</span>`);
    expect(html).toContain('<span class="pal-permission__title">Location</span><span class="pal-permission__note">Wi-Fi network names</span>');
    expect(html).toContain("Accessibility, Calendars, Full Disk Access, Input Monitoring, Location are not granted");
    expect(html.match(/>Grant…<\/button>/g)?.length).toBe(4);
    expect(html).toContain(">Open…</button>");
    expect(html).toContain("Overview</button>");
    expect(html).toContain("nothing is asked at launch");
    expect(html).not.toContain("Ask on first launch");
  });
  it("has no buttons once everything is granted", () => {
    const html = page({ permissions: allGranted, onRequestPermission: noop, onOpenOverview: noop });
    expect(html.match(/data-granted="true"/g)?.length).toBe(5);
    expect(html).toContain("Every permission pal can use is granted.");
    expect(html).not.toContain("Grant…");
    expect(html).not.toContain("Overview</button>");
  });
  it("says when Full Disk Access has nothing to probe", () => {
    const html = page({ permissions: { accessibility: true, calendar: "unavailable", input_monitoring: true } });
    expect(html).not.toContain("Calendars");
    expect(html).not.toContain("Full Disk Access");
    const html2 = page({ permissions: { accessibility: true, full_disk_access: undefined, input_monitoring: true }, onRequestPermission: noop });
    expect(html2).not.toContain("nothing to probe");
    expect(permissionRows({ accessibility: true, input_monitoring: true }, { users: { full_disk_access: [{ who: "OTP", why: "reads the Messages database" }] } }).find((r) => r.id === "full_disk_access")?.state).toBe("unknown");
  });
  it("gives every row an anchor for the search", () => {
    const html = page({});
    for (const a of ["general:shortcuts", "general:theme", "general:position", "general:pop-to-root", "general:backspace", "general:login", "general:menubar", "general:file"]) expect(html).toContain(`data-anchor="${a}"`);
    // A hand-written time that is none of the choices still shows as picked.
    expect(page({ value: { ...general, popToRoot: "after 45s" } })).toMatch(/<option value="after 45s" selected="">Within 45s<\/option>/);
  });
  it("is found by any word of a row's description, not only its label, and every indexed anchor is on the page", () => {
    const find = (q: string) => generalIndex.filter((e) => `${e.label} ${e.hint ?? ""} ${e.keywords ?? ""}`.toLowerCase().includes(q)).map((e) => e.label);
    expect(find("dock")).toEqual(["Menu bar icon"]);
    expect(find("crash")).toEqual(["Launch at login"]);
    expect(find("pop level")).toEqual(["Backspace goes back"]);
    expect(find("permissions grant")).toEqual(["Permissions"]);
    expect(find("comments")).toEqual(["Config file"]);
    expect(find("catppuccin")).toEqual(["Theme file"]);
    expect(find("unread")).toEqual(["Glance strip"]);
    expect(find("phone")).toEqual(["Use pal from other devices", "On your phone"]);
    expect(find("iframe")).toEqual(["Inside other sites"]);
    const remote = { status: { enabled: true, serving: true, port: 7373, url: "https://pal.lan", address: "https://pal.lan", trusted_proxies: [], token: "t", connected: 1, app: { version: null, ca: null }, embed_origins: ["https://app.example"], embeds: [{ origin: "https://app.example", token: "e", hide: ["audio/volume"] }], pending: ["https://asks.example"], denied: [] }, onEnabled: noop, onPort: noop, onProxy: noop, onReplaceToken: noop, onCopy: noop, onEmbedOrigins: noop, onEmbedAnswer: noop, onEmbedHide: noop, barItems: [{ key: "audio/volume", title: "Volume" }, { key: "stats/cpu", title: "CPU" }] };
    const html = page({ value: { ...general, glance: ["gmail/unread"] }, glanceItems: [{ key: "gmail/unread", title: "Gmail › Unread" }, { key: "weather/weather", title: "Weather › Weather" }], permissions: { accessibility: true, input_monitoring: true }, themeFile: { status: settingsThemeFile, onChange: noop, onEdit: noop, onOpenDir: noop }, remote });
    for (const e of generalIndex) expect(html, e.label).toContain(`data-anchor="${e.anchor}"`);
    expect(html).toContain("https://asks.example wants to show pal");
    expect(html, "a site's default bar items, the hidden one struck").toMatch(/aria-pressed="false" title="audio\/volume"><s>Volume<\/s>/);
    expect(html).toMatch(/aria-pressed="true" title="stats\/cpu">CPU</);
    // The glance strip's chosen item is pressed and numbered by its place in the strip.
    expect(html).toMatch(/aria-pressed="true"><span class="pal-glance-pick__n">1<\/span>Gmail › Unread/);
  });
  it("has the update and usage switches, found by their words, the usage one with a link to what is sent", () => {
    const html = page({ value: { ...general, autoUpdate: false }, onOpenLink: noop });
    expect(html).toContain('aria-label="Updates"');
    expect(html).toMatch(/role="switch" aria-checked="true" aria-label="Check for pal updates"/);
    expect(html).toMatch(/role="switch" aria-checked="false" aria-label="Update extensions automatically"/);
    expect(html).toMatch(/role="switch" aria-checked="true" aria-label="Share anonymous usage"/);
    expect(html).toContain(">What is sent</button>");
    const find = (q: string) => generalIndex.filter((e) => `${e.label} ${e.hint ?? ""} ${e.keywords ?? ""}`.toLowerCase().includes(q)).map((e) => e.label);
    expect(find("telemetry")).toEqual(["Share anonymous usage"]);
    expect(find("registry")).toEqual(["Update extensions automatically"]);
    // A page not handed them (an older caller) leaves the groups out.
    expect(page({ value: { ...general, checkUpdates: undefined, autoUpdate: undefined, usage: undefined } })).not.toContain('aria-label="Updates"');
  });
});
