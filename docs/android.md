# pal on Android

`android/` is a thin app around pal's own page (docs/design/remote.md). The
machine pal runs on serves everything you see, so a new pal is a new app
without installing anything: the page reloads itself when the machine's
build has changed, while it is out of sight. The app adds what a browser
tab cannot:

- the phone's own apps in root search, by name, under "On this phone";
- a home that is the phone's: before you type, **Frequent** is what you open
  on this phone, its own apps included, counted on the phone and sent
  nowhere (a few palettes are suggested until there is enough to count).
  What the computer would show there stays out: its frequent apps and
  files, its clipboard, and the Now rows about the computer itself. A Now
  row from a service stays (an event to join), and a search still finds
  everything;
- three home screen widgets: **search** (a field, a microphone, and what
  you open most as chips when it is tall enough), **cards** (the field with
  pal's glance cards under it), and **one bar item** as a card;
- pal over whatever is in front: the search field, a card, a tile and the
  icon's long-press menu open it as a small window, and the app or home
  screen behind it is where back or a tap beside it lands;
- **a text you selected or shared** ("pal" in the menu over a selection, or
  in the share sheet): what can be done with it, below;
- search over everything at once: the phone's apps, pal, and under the
  first results the web and the assistant in atc (the first two of
  `general.fallbacks`, [docs/config.md](config.md#general));
- your own Quick Settings tiles and home screen icons, below;
- `pal://open`, `pal://bar` and `pal://settings` links (docs/links.md).
  A link from another app never acts on the machine (`pal://run`,
  `pal://paste`); only a tile or an icon you put there does.

It keeps nothing but the address, the certificate it trusts, the page's
cookie and those counts, and talks to no other server.

## A text from another app

The palettes that work on a text answer first with their results (Translate,
Turkish), then come Copy on the computer and Search pal for it, then
everything that takes a query: the web, a todo, a calendar event, the
assistant in atc. **Replace** on a result puts it where the text was
selected; in a text that can't be edited, and for a shared one, a tap
copies it. Any row that pastes on the computer (an emoji, a snippet) does
the same here, so you can search for one instead.

Opening pal on a text hands it to those palettes right away, so Translate
sends it to the service set in its settings, as it does on the computer. An
extension joins with `text` on its palette in `pal.json`
([docs/extensions.md](extensions.md)).

A Samsung phone leaves new apps out of that menu: select something, then
⋮ › Manage apps, and switch pal on.

## Tiles, icons and widgets of your own

Hold a row or a palette, or open its actions, for **Add to home screen**
and **Add to Quick Settings**. A row runs as it would in pal, on the
machine, without opening anything; what it says shows as a line on the
phone, and one that needs an answer opens pal there. A palette opens over
what is in front. Hold an item on the bar for a widget of it, or a tile
that says what the item says and opens its popover. There are six tiles;
Settings › General › Remote lists and removes them.

## An unfolded phone

From 760 px on, the root has two halves: the list, and the bar item you
last opened, which stays there while you search. A palette that shows
details uses the second half for those.

## Set it up

1. Turn on Settings › General › Remote on the machine.
2. Open **On your phone** there and scan the code with the phone's camera.
   The page it opens has the app, and a link that connects the installed
   app. Or type the address in the app.
3. Allow the phone to install from the browser when it asks.

The code carries the machine's token, so treat it like the token. A
`pal://pair` link always asks before the app connects.

**Certificates.** An address with a public certificate, or plain `http`
on your own network, needs nothing. Where a private authority signs the
address, the app shows its fingerprint and asks once, and from then on
trusts that authority for this address only; nothing is installed on the
phone. The code carries the fingerprint, so a scanned setup checks it
without asking.

## Updates

The app asks the machine for `/app/version.json` every few hours and when
you press Check for updates (Settings › General › Remote › This app). A
newer build is downloaded and checked: its hash, that it is this package,
and that it is signed by the key the installed one was. An Update button
then shows on the strip, and a tap puts it in. Android asks once whether
pal may install apps, and Play Protect may ask about a build it has not
seen, which is why nothing is installed without the tap.

## Build and publish

The app is not in pal's releases; you build it with a key of your own.
It needs JDK 17 and the Android SDK (platform 35).

```sh
make android            # tests, builds, signs: android/dist/{pal.apk,version.json}
make android-publish    # puts both where the pal on this machine serves /app/ from
```

- **The key**: `~/.config/pal-android/` (or `./gradlew -Ppal.secrets=DIR`)
  with `release.jks` and `keystore.env`. Keep it: a build signed with
  another key cannot update an installed app.
- **The version** is the commit count, and an update's notes are the
  subjects of the last commits that touched `android/`, so write those for
  whoever reads them on the phone.
- **A private authority**: `make android-publish APP_CA=ca.pem` serves its
  certificate too, and Settings' code names its fingerprint.

## What the machine serves for it

| Path | Sign-in | What |
| --- | --- | --- |
| `/app` | no | The download page the code opens. |
| `/app/version.json` | no | `versionCode`, `versionName`, `apk`, `sha256`, `size`, `notes` (`[{v, text}]`, newest first). |
| `/app/pal.apk`, `/app/ca.crt` | no | The app, and the private authority's certificate. |
| `/__pal/cards.json` | yes | The widget's cards, ready to draw: text, colours, pictures as PNG, the link a tap opens. `?keys=ext/item,...` answers for those bar items instead of the glance strip's. |
| `POST /__pal/run` | yes | Runs the `pal://` link in the body (a row, a bar item's action, an extension's route) and answers `{ say, copy, open, link }`: a line, a text for the phone's clipboard, addresses to open, and where in pal to go on. A request from another site's page is refused. |

They come from `app/` in the profile's data folder
(`app/src-tauri/src/phone.rs`); with another profile than `default`, give
`make android-publish` its `APP_DIR`.

## Where to change what

What pal looks like or does on a phone belongs in the page
(`app/src/RemoteShell.tsx`, `remote.css`), and which cards the widget shows
and how in `phone.rs`: both reach phones with the next pal. Only what
needs Android goes in `android/`. The two meet in `app/src/phone.ts` and
`Bridge.kt`; a page may be newer than the app around it, so a call the app
does not have is skipped (`tell`).
