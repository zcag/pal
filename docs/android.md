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
- a home screen widget: a search field, and pal's glance cards under it;
- a search tile for quick settings, shortcuts to the palettes you use most
  under a long press of the icon, and "Search in pal" for selected or
  shared text;
- `pal://open`, `pal://bar` and `pal://settings` links (docs/links.md).
  Links that act on the machine (`pal://run`, `pal://paste`) do not run
  from a phone.

It keeps nothing but the address, the certificate it trusts, the page's
cookie and those counts, and talks to no other server.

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
| `/__pal/cards.json` | yes | The widget's cards, ready to draw: text, colours, pictures as PNG, the link a tap opens. |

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
