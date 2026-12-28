# Remote: pal in a browser

Design spec, 2026-11-08. A pal running on one machine (marko) serves its
whole UI to a browser on another device (a phone, a laptop, a tablet): the
panel, the bar, Settings, the store, every extension. Status: in progress.

## Goals and non-goals

- Everything pal does is usable from a browser on another device, against
  the pal that runs there: search, palettes, live views, forms, bar items
  and their popovers, Settings, the store, games.
- Nothing about an extension changes. Extensions keep calling the SDK and
  answering with effects; whether the person is at the machine or on a
  phone is the shell's business.
- One path. The UI in a browser is the same bundle, the same pages and the
  same commands as in the app; there is no second implementation of any
  command, page or capability.
- Off by default; a switch in Settings turns it on.
- Non-goals for now: several pals federated into one list, pal running in
  a browser without a machine behind it. A native mobile UI is one too:
  the Android app (docs/android.md) is a shell around this same page.

## How pal is split, and the seam chosen

1. **Pages to shell.** The React pages call the Rust shell through Tauri:
   `invoke` for the commands in `lib.rs`'s `generate_handler!`, `listen` for
   the `pal://` events, which all leave through `events::emit` and
   `events::emit_to` (`app/src-tauri/src/events.rs`), and two URL schemes,
   `icon://` (`icon.rs`) and `ext://` (`surface.rs`).
2. **Shell to host.** Newline-delimited JSON over stdio, both ways
   (`host.rs`, `host/src/bridge.ts`).
3. **Extensions** run inside Bun and use its APIs directly
   (`sdk/src/exec.ts`), so they always act on the machine the host runs on.

Remote is a second transport for seam 1 and nothing else. The pal on marko
stays the whole pal; a browser is one more set of pages.

Splitting at seam 2 (host on marko, shell on the phone) was rejected: the
`core/...` capabilities and the extensions' own spawns would act on two
machines, and a phone has no shell to run.

## The transport

**Server.** `remote.rs` in the shell runs an HTTP server when
`[remote] enabled` is set:

| Path | Serves |
|---|---|
| `/` and the bundle's files | the app's frontend, from the shell's own embedded assets (`AppHandle::asset_resolver`) |
| `/__icon/<path>` | what `icon://localhost/<path>` answers, through the same `icon::respond` |
| `/__ext/<path>` | what `ext://localhost/<path>` answers, through the same `surface::respond` |
| `/__pal/ws` | the IPC socket |

**Calls.** A message `{ id, cmd, args }` on the socket is fed to the
existing command handlers with Tauri's own entry point,
`Webview::on_message(InvokeRequest, responder)`, on the panel's webview,
with the request's `invoke_key` from `AppHandle::invoke_key()`. The reply
`{ id, ok | err }` is what the responder got. So every command the app
registers is reachable from a browser, with its argument parsing, its
state and its errors, and no table of commands is kept anywhere else.

**Events.** `events::emit` sends to every Tauri window and to every
connection; `events::emit_to(label)` sends to that window or, for a
remote label, to that connection only. The connection says which events it
listens to, so a busy event (`pal://view`) only travels where a page waits
for it.

**The page.** `app/src/remote.ts` installs, before anything else runs,
what Tauri's runtime would have put on `window`: `__TAURI_INTERNALS__`
with `invoke` over the socket, `transformCallback`, `convertFileSrc` to
the `/__icon` and `/__ext` routes, and the current window's label; event
`listen`/`unlisten` are served locally from the socket's events. The pages
keep importing `@tauri-apps/api` and do not know which transport they are
on. `main.tsx` installs it when the page is not inside Tauri (and is not
the gallery).

## Callers: the one abstraction

Some commands care which page called: a pick hides the window it came
from, a live view is pushed to the page showing it, a bar popover sizes
itself. Today they take `tauri::Window` and read its label. They take a
`Caller` instead (a `CommandArg`), whose label is the window's, or for a
remote call the connection's: `remote:<connection>:<page>`, where page is
`main`, `bar` or `settings`. The connection's label rides in the
`InvokeRequest`'s headers, which `Caller` reads.

Everything keyed by a window label today (views.rs's table, the store's
"opened" bookkeeping, effects' `hide_first`) keys by the caller's label, so
two people (the laptop's panel and a phone) each keep their own level,
cursor and live view. `remote::page_of(label)` maps a remote label back to
the page it stands for where behaviour depends on the page ("the bar
popover's pick hides the popover").

## Where an effect lands

An `Effect` (`sdk/src/protocol.ts`) is data, so the shell decides where it
runs by the caller:

| Effect | From a remote page |
|---|---|
| `copy`, `open` of a URL, `hud`, `large_type`, `toast`, `confetti` | on the device in hand: the page writes the clipboard, opens the URL, shows the HUD or Large Type in the page |
| `copy_files`, `paste`, `focus`, `layout`, `space`, `dialog`, `open` of a path or an app | on the machine pal runs on: pal on marko controls marko, which is what a remote pal is; refused with a toast saying why when the machine has nothing to act on |

`effects::apply_from` takes the caller and splits the envelope: what is the
device's goes back in the envelope under `client` (the page runs it after
the pick resolves); the rest runs as today. A HUD line for a remote caller
is an event to that connection, and HUD lines with no caller (a link's
outcome, an extension's later `effects.run`) go to the local HUD and every
connected page. Settings' web links (`settings_open_link`, answered by
the page) and Copy deep link (`link_copy`, through `apply_from`) are the
device's too.

Capabilities that need someone at the machine (`color.sample`, `selection`,
keycast, screen OCR) keep answering for the machine. Whether palettes built
only on those should be hidden on remote pages is left open until the list
proves noisy.

## The bar in a browser

On a phone there is no menu bar, and on Linux pal draws no bar at all
today (`bar::SUPPORTED`). The browser gets a strip of its own: a third bar
target, `web`, beside the menu bar and sketchybar. Its renderer is the
page: the strip is the existing `BarStrip` component (`app/src/ui/BarStrip.tsx`,
the one the gallery and Settings › Bar already draw from `bar-model.ts`), at
the top of the page, with the live items and the bar's look; a tap opens
the item's popover as a sheet, which is the existing bar page (`BarPage`)
with a remote label, so menus, views, forms and actions are the same code.
The items render, refresh and follow their rules while a page is connected
on every platform, so marko's bar items exist for the first time.

In the shell the strip is the `Web` target (`bar/web.rs`): it takes every
item that draws (enabled, not `off`, its conditions and rules applied) while
a page is connected, whatever the native target, in the look of the target
the item lands on. `bar_web_items` answers the strip, `{ items: [{ key,
item, look, position }] }` by `order` then key (`item` the wire `BarItem`
without its popover parts, `look` the resolved `BarLook` in the page's
spelling), and `pal://bar/strip` carries the same to every page when it
changes. `bar_web_open(key)` from the page's `bar` sheet sends it the
popover's own `pal://bar` show (or runs `onOpen` for an item with no menu),
and `bar_action`, `bar_refresh` and `bar_hide` route by its label. The
first page connecting starts the render loop off macOS, the last leaving
stops it (`bar::on_pages`).

## Auth

The socket and the routes refuse a request that is neither from one of
the user's own tailnet devices (`tailscale whois` on the peer address, as
atc does) nor carrying the token (`[remote] token`, made on first enable,
shown and replaced in Settings, sent once as `?token=` and kept as a
cookie). A remote page can run anything marko's extensions can, so this
is not optional.

The Android app's own files (`/app`, `/app/version.json`, `pal.apk`,
`ca.crt`) need no sign-in: a phone asks before it has one, and there is
nothing private in them. Its widget's cards (`/__pal/cards.json`) do.

## A page left open

On connecting, a page is sent `pal://build`, a hash of the served index.
When a reconnect brings another one the page is older than its server and
reloads, only while hidden or just shown, so nothing goes from under
anyone's hands. Files named by their hash are cached for good, the index
never.

## Settings and config

`[remote]`: `enabled` (false), `port` (7373), `token`. Settings › General
has a Remote section: the switch, the port, the address to open (the
machine's hostname, never localhost), the token with Copy and Replace, and the sites allowed to frame pal (`embed_origins`, below).

## The page on a phone

- The panel is the page's home: always shown, no hotkey, no hide; the
  search field focused on load only on a device with a keyboard.
- Rows and actions take taps: tapping a row is Enter, a long press or the
  row's chevron opens its actions (the ⌘K panel) as a sheet.
- Narrower than the panel (under 760 px, remote.css's phone layout) the
  page asks for compact views (`{ compact }` on the socket,
  `views::is_compact`), as in the bar popover, and shows no detail pane
  beside the list (⌘I previews the row as a level). A phone narrower than
  a popover (420 px) lays the page out at 420 and draws it to fit, so a
  view's fixed widths (`POPOVER_W`) fit.
- A view with a `touch` tree (docs/extensions.md) is drawn from it on a
  touch screen, at the screen's own width. Any other view is zoomed to fit
  there and its clickable rows are 40 px at least.
- A glance card opens its item's sheet (`bar_web_open` with the card's
  `line` for a line), not the popover on the machine.
- Back is the browser's back (each level is a history entry).
- Settings is `?settings`, reached from the page's menu.
- The page installs as an app (a web manifest, the app's icon).

## pal inside other web apps

Built as embedding by frame (the user doc is `docs/embed.md`). A web app
puts `<pal-panel>` or `<pal-bar>` from `@zcag/pal-web` (`web/`, plain TS,
no framework) in its page; each is an iframe of the pal server's own page
in an embed mode, so the transport, the pages, the commands and auth are
the remote page's, and nothing is implemented twice.

- **The page.** `?embed=panel` is RemoteShell with the panel alone,
  `?embed=bar` with the strip alone (`embed.ts`, `embed-shell.ts`,
  `embed.css`): no Settings link, no history entries of its own (they
  would land in the host's history), `?palette=` as the panel's start and
  where a pick returns, `?theme=` over the configured theme. A bar item
  opens as the same sheet as on the remote page, drawn under the strip;
  the frame grows over the host's page while it is open.
- **Talking to the host.** `postMessage`, typed in `web/src/protocol.ts`,
  which both sides import. The host speaks first (`hello`, repeated until
  answered); the page answers only to that message's origin and posts to
  no other, never `*`. The browser has already held that origin to the
  allowed list (below), so the page needs no list of its own. The page
  tells the host its height (the bar), its scheme (a frame whose scheme
  differs from its page's gets an opaque backdrop), and `pick`, `hud`,
  `copy`, `open`, `bar-open`, `bar-close`; the host calls `focus`,
  `reset`, `open`, `query`, `close`. A sheet inside a bar embed hands its
  picks, copies and opens up to the embed (`sheet.ts`), which passes them
  on. Copies and URL opens are seen where the device's effects already run
  (`remote.ts` `device`); `links=host` leaves a URL to the host.
- **Who may frame.** `[remote] embed_origins`. Every page pal serves sends
  `Content-Security-Policy: frame-ancestors 'self' <origins>`, so the
  normal remote page is no longer frameable by anyone else either
  (clickjacking), and an embed shows only inside a listed site. An entry
  that does not parse as an origin is dropped, so the list cannot add to
  the header.
- **Tokens.** Each allowed origin has its own token, `sha256("pal-embed",
  token, origin)` cut to 128 bits, so it needs no storage: a site never
  holds the main token, taking it off the list revokes its token, and
  Replace changes them all. Settings shows a Copy snippet per site. A
  framed page gets no `SameSite=Strict` cookie, so with `?embed` the token
  is kept in a partitioned cookie (`SameSite=None; Secure; Partitioned`)
  and also rides on the socket's URL. That needs pal on https and a
  browser that keeps partitioned cookies; Safari's handling is untested.
  On the user's own tailnet devices no token is needed.
- **The shell's own rows.** A pick on a welcome, fallback or pal command
  row now runs its effects for the caller (`effects::apply_from`), so a
  URL they open lands on the device, as an extension's does.

pal serves the elements itself at `/__pal/web.js` (app/vite.web.config.ts
builds the package into one module; remote.rs `web_module` answers it with
no sign-in and `Access-Control-Allow-Origin` for an allowed site), so a
site loads the copy that matches the pal it frames and carries none of its
own.

**One tag** (`/__pal/embed.js`, `web/src/embed.ts`, built by the same
config with `--mode embed`). Every host ended up writing the same code
around the elements (atc's was ~90 lines: the overlay, the keys, a store
for the bar's on/off and hidden items, a Settings section to pick them,
`--palbar-h`), so it moved into pal and a host carries the tag only.
- *Asking.* The module is served to any origin (`*`): it holds nothing,
  and a site not yet allowed has to load it to ask. It then fetches
  `/__pal/embed.json` (any origin may read the answer): `allowed`, `signed`
  (this device gets in: its tailnet or `?token=`, so the frames will not
  show the sign-in page), the site's default `hide`, and `build`, a hash of
  the pages, by which a page left open sees that pal was updated
  (`web/src/update.ts`). A site neither
  allowed nor in `embed_denied` is kept in memory as pending (8 at most,
  until pal restarts) and Settings lists it with Allow and Deny
  (`remote_embed_answer`); the allow list stays pal's, a site cannot add
  itself.
- *Hidden items.* The strip's own picker (a right-click or a long press,
  `embed-picker.tsx`) changes the frame's hidden set at once and tells
  the host `bar-hide`; `<pal-bar>` takes it as its `hide`, and the module
  keeps it in the host page's `localStorage`, which is per site by
  construction. Until a device picks, `[remote] embed_bar_hide` for the
  site applies, so a site's quiet default needs no host config.
- *On a phone.* Popover and panel are sheets of the screen's width, laid
  out at its real width. The strip keeps its size, with a small pal button first
  (`opener`), since a phone has no shift P. A frame cannot see the host's
  safe area, its keyboard or its back button, so the host element does
  those: it sizes the frame to what the visual viewport shows, tells it the
  bottom `inset`, and keeps one history entry per open layer
  (`web/src/layers.ts`; the frames tell `layers`, back is the call `back`).
  An entry copies the host's `history.state`, so its router sees the same
  page. A finger pulling a sheet down is read in the frame it lands in, by
  the screen's coordinates (`web/src/pull.ts`), and whoever holds that
  frame moves it.
- *Theme.* The host page's background, read through a 1×1 canvas so any
  CSS colour works (`oklch()` included), else its `color-scheme`, else the
  device's; watched with a MutationObserver on `<html>` and `<body>`. A
  change reaches the frames as a live `theme` call, not a reload.
- *Host tokens.* A page's `--pal-<token>` custom properties (the theme
  file's set, `web/src/tokens.ts`, kept equal to `pal_core::theme::TOKENS`
  by a test) are read off `<html>`'s computed style, colours the browser
  reads but pal does not (`oklch()`) passed as `rgba()` through the
  canvas, and sent to each frame (`tokens` call, kept by the element across
  reloads). The frame has them checked by the theme file's own checker
  (`theme_check`, `theme::check`) and sets them over the file's section
  (`applyHostTokens`); dropped ones come back as `warnings`, which the
  element logs on the host's console. Re-read on the same observer as the
  scheme, so CSS inside the host's dark rules is enough.
- *Keys* are pal's (shift P, shift B) on every site, so a person learns
  them once; `data-keys` changes or drops them, and a key in a field or one
  the page already handled is left alone.

Left open: an embed token is accepted by any page, not only framed by its origin (it
is a bearer token like the main one); a host cannot place a bar popover
itself; and pal as a library (an app shipping its own extensions and
running the host, which needs the shell's state pulled out of
`AppHandle`) is still later.
