# Changelog

## Unreleased

- **pal for Android**: an app around pal's own page, with your phone's apps in root search, a home screen widget with pal's glance cards, a search tile, and "Search in pal" for selected text. Settings › General › Remote shows a code that sets it up, and it updates from your own machine ([pal on Android](android.md)).
- **pal over any app on Android**: a search widget with a microphone and your most opened palettes and apps opens a small pal over the home screen, and one search covers the phone, pal, the web and the assistant.
- **Select text in any Android app and tap pal**: translate it, fix its Turkish, save it as a todo, copy it to the computer; Replace puts the result back where the text was.
- **Your own tiles and icons on Android**: hold a row for a Quick Settings tile or a home screen icon that runs it, or a bar item for a widget of it.
- **An unfolded phone shows two halves**: the list, and the bar item you last opened beside it.
- **The Android app's home is your phone's**: Frequent counts what you open on the phone, its own apps included, and the computer's apps, clipboard and switches stay out until you search for them.
- **A page left open keeps up**: pal in a browser reloads itself after pal was updated on the machine, while you are not looking at it, and reconnects at once when you come back to it.
- **pal on a tablet or an unfolded phone** fills the screen, with a bar sized for a finger.
- **Back on a phone clears what you typed** before it leaves pal.
- **pal on any web page with one tag**: `<script type="module" src="https://pal.lan/__pal/embed.js">` puts pal's bar across the top and the panel on shift P, follows the page's light or dark, and gives the page `window.pal` to open pal from its own menus. Nothing shows until you allow the site ([pal inside other web apps](embed.md)).
- **A site asks before it shows pal**: the first time a page with the tag opens, Settings › General › Remote lists it with Allow and Deny, instead of you copying its address in.
- **pal takes on the site's look**: a page sets pal's theme tokens (`--pal-accent`, `--pal-bg`, `--pal-font-ui`, the radii…) in its own CSS, light and dark, and pal's bar and panel on it match and follow the page's theme flips; `pal.theme({...})` does it from code.
- **Which bar items show on a site**: a right-click on the bar there picks them for that device; each allowed site also has its own default in Settings.
- **pal on a phone, inside your web apps**: a pal button at the left of the bar opens the panel; popovers and the panel are full-width sheets you pull down, tap beside or go back from; long press a row for its actions. Text and rows are sized for a finger.
- **A web page with pal on it picks up a new pal by itself**, once you have been away from it for 5 minutes.
- **Wisp's popover by touch**: swipe right for To do, left for Read or Done, with Undo; tap to read and answer, tap a message to react or reply.
- **Extensions can draw a view for touch** (`View.touch`): its own tree, swipes, long press and bottom buttons.
- **Extensions trust the certificates your system trusts**: a service behind your own or your company's certificate authority (an `https://` address on your home network) no longer fails with "unable to get local issuer certificate".

## 0.18.11 · 2026-11-16

- **Bar items can sit in a capsule**: on sketchybar an item's background now runs behind all its segments with round ends, and `subtle` draws it in the bar's own text colour, faint, so a group of counts reads as one thing on a busy bar. Wisp's inbox uses it.
- **Logos that take the bar's colour**: a template picture is drawn in the item's ink on sketchybar too, as it already was on the macOS menu bar.
- **Fixed: a pal command run while pal was not open could start pal without its extensions**: started that way, through the `~/.local/bin/pal` link, it now finds its own bundle.

## 0.18.10 · 2026-11-16

- **Bar items can show real logos**: a segment of an item may be a picture, a product's own logo, an SVG included. On the macOS menu bar each such segment becomes a status item of its own, in its colours; on sketchybar it is the segment's icon.
- **A click on one segment of a bar item is that segment's**: the extension can open the popover right where that segment points, as Wisp's per-network counts open on that network's tab.
- **A conversation opens at its newest message** and stays there as new ones arrive, unless you scrolled up to read (`View.follow`, for any view).
- **Fixed: a reply with a lone surrogate character lost the whole reply** in the extension host.

## 0.18.9 · 2026-11-10

- **Fixed: on GNOME, pal kept one CPU core busy while idle** (#2): its clipboard watcher looped when GNOME refused the clipboard watch it asked for. It now hears about copies from X11, which GNOME passes every copy to, and uses no CPU while nothing is copied, an image on the clipboard included.
- **Less work while idle everywhere**: the privacy item on Linux is told when a microphone or camera starts or stops instead of scanning every process every 2 seconds; the bar's state files are written once a second at most, not on every update; nothing renders for a bar nobody sees; and hidden windows (Settings, the panel) stop polling.
- **An extension host that keeps crashing** is restarted after a growing pause, up to 30 seconds, instead of twice a second.
- **Stats and Media** stop their own polling when no bar shows their items.

## 0.18.8 · 2026-11-10

- **Fixed: on an X display with no window manager the panel hid as soon as one started**; the focus a starting window manager takes no longer closes it.

## 0.18.7 · 2026-11-10

- **Fixed: the AppImage quit right after starting on a desktop with systemd**: it handed itself to `pal.service`, which could not run a file inside the AppImage. Started from an AppImage, pal now stays and opens its panel, and Launch at login starts the AppImage file itself.

## 0.18.6 · 2026-11-10

- **Fixed: pal quit at once where systemd has no user session** (a container, a sandbox such as firejail): it tried to move itself under `pal.service` and exited. It now stays and runs, and opens its panel when started by hand.

## 0.18.5 · 2026-11-10

- **Linux: pal opens its panel when you start it** from the app menu, a terminal or the AppImage, instead of only adding its tray icon. Starting at login stays quiet; a login script that runs `pal` itself should run `pal --background`.

## 0.18.4 · 2026-11-10

- **The Linux AppImage runs on older systems**: it needs glibc 2.35 (Ubuntu 22.04, Debian 12 and newer) instead of 2.39, and it starts for every user, under firejail too, where it failed with "Permission denied".

## 0.18.3 · 2026-11-09

- **Fixed: a bar item's picture written with `~/`** (`icon = "~/icons/work.svg"`) still showed a broken image in a browser; it draws now, on the menu bar too.

## 0.18.2 · 2026-11-09

- **Fixed: a bar item with a picture from disk** (`icon = "~/icons/work.svg"`) showed a broken image on pal in a browser and on `<pal-bar>`; it draws the picture now.

## 0.18.1 · 2026-11-09

- **Cleaner menu bar counts**: a count is just the number after the title (`Inbox 3`), without the dot before it, the way sketchybar draws it. Calendar's Upcoming item no longer adds a dot for an event with a call; its tooltip still says Enter joins.
- **The bar strip in a browser follows your layout**: items sit on the side their position says (left, middle, right) in their order, and a strip wider than the page scrolls as one, by mouse wheel too.
- **`<pal-bar>` and `<pal-panel>` in your web app**: pal serves `@zcag/pal-web` itself at `/__pal/web.js`, so a site always loads the copy that matches the pal it shows; `<pal-bar>` can hide items by key and tells the page when pal would hide.

## 0.18.0 · 2026-11-08

- **pal in a browser**: turn on Settings › General › Remote and open pal from your phone or another computer, running against the machine it is on: the panel as the home screen, your bar items as a strip on top with their popovers as sheets, Settings, and the games. What you copy and the links you open land on the device in your hand; pasting, windows and files act on the machine. Your own tailnet devices get in as they are, anything else signs in once with a token, and it can sit behind a name like `https://pal.lan`. Add it to your phone's home screen to use it as an app.
- **Bar items on Linux**: they draw on a browser page's strip, so a Linux pal's bar items are there to use for the first time.
- **pal inside your web app**: `<pal-panel>` and `<pal-bar>` from `@zcag/pal-web` put your palettes and bar items in a site you allow under Settings › General › Remote, with what you pick, copy and open handed to the page.
- **Spotify plays on the TV**: T in the Now Playing view (⌘T on its row) moves the playback to a TV on the device list, or opens Spotify on the Apple TV first; the lyrics view opened from the commands follows the song.
- **Fixed: a tap on a touch screen ran the highlighted row** instead of the one tapped.
- **Fixed: the microphone item failed when no input was the default**; its popover now lists the inputs to pick from.
- **Fixed: Hyprland 0.57** windows and displays (window verbs and arranging monitors), and an Apple TV start time past an hour reading 62:05.

## 0.17.4 · 2026-10-27

- **Samsung TV, one remote over everything the TV tells**: the input on screen is lit and a chip jumps straight to HDMI 1–4 (you can name them), the sound output is a row of chips (TV Speaker, Q-Symphony, the soundbar) with Reconnect sound (⇧S) for when the soundbar goes quiet, the volume slider works on a soundbar too, and V opens a Picture page with the modes and sliders. W opens the copied link on the TV. It pairs the TV's IP Control once, with a second Allow on the TV.
- **The Apple TV remote picks where the sound plays** when it shares a group with a TV that offers it (Settings › Groups › Sound plays through), and O opens the Samsung TV remote over it, and back.
- **A YouTube video in the browser plays on the Apple TV** from where the tab is: Browser Tabs' Play on Apple TV, or L in the Apple TV remote.
- **The app in front leads**: while a browser is in front, its tabs come first at the root for the word you type; Settings › App in front turns it off per palette.
- **Fixed: the volume slider jumped** before settling while you dragged it.

## 0.17.3 · 2026-10-22

- **A crowded sketchybar makes room**: when the items beside the notch would run into each other, the one nearest the collision shows just its icon until they fit, and gets its text back when there is room again. Counts, urgent items and items with no icon keep theirs.
- **WhatsApp's bar hears new messages within a second** instead of at the next two-minute check, and marking a chat read or sending from pal updates the count at once.
- **WhatsApp shows photos and stickers** in a chat's pane, with their captions, when the archive kept them.
- **Fixed: keeping the Mac awake could report "Not kept awake"** right after it started.

## 0.17.2 · 2026-10-20

- **Calculator converts on its own**: `50 lbs` answers in kg, `180 cm` in inches, `100 mph` in km/h, with no `to` needed; a sum like `1.5 kg + 300 g` shows its total, then the same in pounds.
- **Search learns from more lists**: picks in palettes that refresh each time they open, such as Home Assistant's, now move them up in search; lists whose order is the point (inboxes, codes, newest first, windows) keep theirs.
- **The panel goes back to the root sooner**: after 30 seconds instead of 90, and Settings › General › Navigation can reopen where you left instead.
- **A steadier switcher**: the held palette is listed as you press, the switcher shows and hides at once, the sidebar opens on hover while peeking without shifting under a click, and cancelling a switch can no longer freeze it.
- **Fixed: raising a window on another Space slid through the Spaces**, and windows closed to the menu bar, as Steam's, were offered as if open.

## 0.17.1 · 2026-10-15

- **Weather, redrawn**: the palette is a photograph of the sky that matches the weather and the hour, with the temperature on the left and two frosted cards: what is coming over the next hours, sunrise and sunset in their place, and the days ahead with each one's span. ← → walk the hours and the sky follows, ↑ ↓ pick a day, L searches for a place. It opens at once on the last reading.
- **Weather warns of rain**: the bar item comes back when rain is likely within 12 hours, in blue, with the time in its tooltip; a shower the forecast doubts is shown lightly rather than as a downpour.
- **Flash games keep their sound setting**: ⌘M (or Sound on/off) mutes a game and is remembered; the games run on Ruffle 0.7.1, and the Flash palette lists the collection's games once you follow it.
- **Fixed: Hue rooms could stay on** after a quick All off, All on, All off.
- **Fixed: Shell's Run again could show the last run's result**, DPI's test page could stay on "Testing…", and Stats' disk item could go blank for a minute after a slow read.
- **Fixed: searching found uninstalled extensions only in pal's own registry**; a game from a collection you added now shows up by name.
- **Fixed: the panel could clip the root and confirm cards** coming back from a one-row palette, and opening an extension right after installing it offered Install again.

## 0.17.0 · 2026-10-15

- **Flash games**: the Flash extension plays old Flash games in the panel through Ruffle, with saves kept in pal and synced to your account, and scores on the leaderboards. Its "Add the Flash games collection" follows a registry that asks for a password.
- **Registries can ask for a password**: adding one asks for it, Settings keeps it in the keychain, and a machine that gets the registry through sync asks once. The password goes only to that registry's own server.
- **Popovers grow taller**: a popover now grows to 720 px before it scrolls, up from 480.
- **Fixed: a game's save could stop being written** once its storage looked full; the size is now counted on the compact file, which doubles the room for saves kept as lists of numbers, as Highway's ghosts are.

## 0.16.1 · 2026-10-09

- **Emoji and icons stay below what you were looking for**: in search, Emoji, Icons, Unicode and the other big lists now show under every section that has the word you typed. `sync` lists your Home Assistant rows before the glyph named sync; when nothing else has the word, as with `smile`, the emoji still lead.

## 0.16.0 · 2026-10-09

- **Clock, built in**: the date and time on the bar, and a popover with the time to the second, the date and week, a month to walk through with the arrows, and world clocks (z adds a city). Enter opens the day in Calendar.
- **Calculator mixes currencies**: `50 usd + 20 try` or `$1.5k - 200 eur to eur` adds them up at the day's rates, shown in your home currency (or the one you name) and in the first one.
- **Highway tells a story**: Lina's texts along a 412 km trip home, rivals with a message of their own, and two endings. Stars are set at a person's pace, and cars open as you finish a region's stops.
- **Fixed: pal froze with Settings open** when a display was connected or removed.
- **Fixed: bar items flickered or went missing**: a Space switch could redraw the whole bar, an item coming back after being hidden stayed off it, an item placed next to a left-side item landed on the right, and a sync after a sketchybar reload put nothing back.

## 0.15.0 · 2026-10-08

- **Watch the best runs on a leaderboard**: a game can keep a replay with your best score, and anyone can watch the run behind a board's times. Highway is first: its replays panel shows the record holder's run beside yours and the 3★ run.
- **Fixed: ⌘→ and other modified arrows did nothing in a popover or the panel**, as with Spotify's next track; they now run their action, or do what the field would do.
- **Smoother lists when a row leaves**: the rows below slide up into its place as it fades, instead of jumping a row once it is gone.
- **Fixed: moving the cursor in a sized box could scroll it a row too far**, as in Games' grid.

## 0.14.2 · 2026-10-06

- **Fixed: a long row of chips squeezed its label to one letter a line**, as in Slack's "Also unread" (0.14.1's fix missed it); the chips now go on to the next line.

## 0.14.1 · 2026-10-06

- **Fixed: after closing a game in its large panel, pal could still open near the top-left corner** instead of in the middle of the screen.
- **Fixed: a long row of chips squeezed its label to one letter a line**, as in Slack's "Also unread"; the chips now go on to the next line.

## 0.14.0 · 2026-10-05

- **Two new games in the store**: **Ramparts**, a tower defense roguelike on a floating island diorama: three acts on a branching map, twelve towers that combine (frost then shatter, oil then fire), relics, commanders and ascensions. **Seedfall**, a mining game: dig through seven biomes to a sleeping Seed at the planet's core, haul ore home, upgrade, build rigs that mine while you're away, then launch the Seed and start on a new planet with permanent perks.
- **Game stats kept per enemy, tower or level now add up across your Macs** like the rest of your progress, however much a game adds later.

## 0.13.1 · 2026-10-05

- **Fixed: back from a game's large panel (⌘⇧F), pal opened near the top-left corner** instead of in the middle of the screen.

## 0.13.0 · 2026-10-05

- **A pal account, if you want one**: Settings › Account signs in with your email and a code, no password. Your settings and installed extensions follow you to a new Mac, so there is no setup step, and every earlier version is kept: History puts back any day's settings. Hotkeys, folders and where the bar draws stay on each Mac; a key from your keychain is asked for once.
- **Game progress on every Mac, never lost**: two Macs that both played are merged, keeping the best score, every unlock and both machines' play counts, never one overwriting the other. The games on play.cagdas.io share the same progress.
- **Leaderboards**: every game has its own, by mode, level or map, many with a daily run: a daily deal in Solitaire, a daily board in Minesweeper, daily dice in Yahtzee, each Wordle puzzle, Vortex's daily. Pick a name to show; signed out, your scores still count, marked anonymous, and every board can hide those. The Games shelf shows each game's boards (⌘L on a game).
- **Wordle's streak counts the daily puzzle only**, as in the original, so a streak kept on two Macs adds up.
- **play.cagdas.io** is the new home of the games in the browser, with the same account, progress and boards; progress saved on palplay.cagdas.io comes along.

## 0.12.1 · 2026-10-04

- **Fixed: a palette opened from the menu bar's popover drew its full-size layout** in the narrow popover. Battery & Power, opened by a click on the battery, showed an empty card with the rest one letter wide; it now stacks the level over the tabs. Displays, the Apple TV, the Samsung TV and Spaces lay out for the popover the same way.

## 0.12.0 · 2026-10-04

- **Apple TV, from the keyboard** (in the store): the clickpad on the arrows, your apps with their icons on the digits, typing into the TV's search, what is playing with its cover, chapters and a seek bar, links you copy played on the TV, and the remote in the menu bar's popover. Setup finds the Apple TV and takes the code it shows.
- **Samsung TV, from the keyboard** (in the store): the remote on the arrows, apps, the volume, power and inputs, typing whenever the TV shows its keyboard. Setup finds the TV; press Allow on it. Everything stays on your network.
- **Devices you use together**: Settings › Groups puts an Apple TV and a TV in one group, so the Apple TV's remote turns the TV's volume, switches its inputs, and power turns both on and off. Pick the two devices; the rest is set for you.
- **Everything playing, in one place**: Now Playing lists what plays on the Apple TV, the TV, Spotify and your Mac, and the empty panel's Now rows show each one. A new Playing card at the top shows whatever is playing, with a line for a second one; a click opens its own remote or player.
- **The magnifier at the root** sits on your query's letters, at a size that reads.
- **Fixed: an extension's name above the list was hard to read** on the dark panel when its colour was a deep one.

## 0.11.0 · 2026-10-03

- **A new look, Ink**: type-led and calm. What you type is the headline, the selected row carries its own keys, the panel is only as tall as its results and fades in as it opens. Inside an extension the panel glows in its colour. The previous look stays as Classic, and Frappé is Ink in Catppuccin colours: Settings › General › Design.
- **Answers first**: a sum, a conversion, the weather now, a translation or a generated password is the large first row, the rest under it.
- **Every popover leads with what matters**: the next meeting with its Join, the track playing, the time left on a timer, the battery, the temperature, the unread count, the alerts firing.
- **Details read like a page**: a pull request, a mail, an event, a container or a file opens with its name, its state and its numbers up top, then the rest.
- **At a glance**: on the empty panel, cards show your next meeting, what is playing, unread mail and the weather; ⌥1–⌥4 opens one. Pick them under Settings › General › Glance strip.
- **⌘K is a sheet** across the panel, in two columns; the arrows move across them.
- **Nothing found? Try these**: a search inside an extension that finds nothing offers to search the web, your files or ask instead. Lists on their way show their rows' outline instead of a blank.
- **Every extension went through**: shorter, plainer words, rows that say one thing, the right icon on each row, fresh store pictures.
- **Fixed: popovers jumped** when opened or switched, showing the last item's contents or an empty frame first; they now appear once their content is ready, and show a loading line while it refreshes.
- **Fixed: the loading bar never stopped** for some setups (a 1Password list waiting for its first visit).

## 0.10.2 · 2026-10-01

- **Night Parade picks up where you left it**: close pal mid-night and the night is waiting, paused, when you come back.
- **Night Parade, easier to win by getting stronger**: as Midnight and the Hour of the Ox begin, choose one of three blessings for the rest of the night (more damage, more projectiles, more area, faster cooldowns, armor, healing or speed). Every night now pays a bonus for how long you lasted, the bosses you beat and the dawn, and the results screen and the title tell you when the shrine has something you can afford.
- **Night Parade, fairer and easier to read**: the burrowing mole shows as a mound of earth moving toward you and gives you time to step away; arrows at the screen's edge point to chests, the golden tanuki and processions off screen; S while paused opens the game's settings; Settings › Night Parade has a volume slider.
- **Fixed: an extension could fail to load** after switching from a copy installed from source to the store's.

## 0.10.1 · 2026-09-30

- **Fixed: Check for Updates could take minutes** while the extensions that update by themselves were installed, and each of them was installed twice. The check now answers as soon as it has looked, says which extensions are updating, and they go in behind it, once.

## 0.10.0 · 2026-09-30

- **Read before you decide**: in the Gmail, WhatsApp, Slack and GitHub popovers, Space opens the row under the cursor in full: the whole mail, the chat's latest messages, a pull request's or issue's text and comments. Its keys still work there (`m` read, `s` star, `r` reply, Enter to open), and Space or Escape takes you back. In the compact panel, ⌘I does the same for any row with details.
- **Ignore until it changes**: `i` in those popovers (⌘⇧I on a row) takes something out of the count and the list until there is news: a chat or a thread until its next message, a pull request until it is pushed to, reviewed, commented on or its checks change. Then it comes back by itself. Nothing is sent: a WhatsApp chat stays unread on your phone, with no blue ticks. The palettes still list them, with Show again: WhatsApp's and Slack's Ignored filter, Gmail's Inbox, GitHub's Hidden filter beside your muted ones.
- **Check for Updates checks your extensions too**, from Settings › About, the menu bar icon or pal's own row, and says what it found; About has Update All for any waiting on you.
- **Settings › About** now holds the upkeep buttons (refresh every list, restart the extension host, reset the ranking) and links to the extension store, the changelog and a bug report.
- **GitHub notifications** show the pull request or issue behind them in the detail pane.

## 0.9.1 · 2026-09-30

- **Fixed: pal could freeze** while macOS showed a "pal wants to control …" prompt for a music app (Spotify, Music) that nobody had answered yet: the now-playing checks piled up behind it until the panel stopped opening. pal now checks once at a time and doesn't wait on the prompt.

## 0.9.0 · 2026-09-30

- **A lighter pal**: 33 extensions come with pal now, the ones that work with no account or setup; the other 47 install when you want them. The ones you use are installed for you on first start, from whichever version you come, with their settings and progress as you left them.
- **Browse extensions**: Settings › Extensions has a Browse view with big cards, categories, search and a few picks to start with, and each extension a page with its pictures in your theme, what it does and what it needs. The Store palette opens on Featured and one section per category; Games lists the ones you have first and the rest below, one Enter from playing.
- **Real logos**: GitHub, Gmail, Google, Spotify, Docker, Grafana, Home Assistant, Hue, Immich, Obsidian, 1Password, WhatsApp, YouTube and GIPHY wear their own logo and colour; pal's own tools keep theirs.
- **Clearer words**: every extension's description says plainly what it does for you.
- **pal.cagdas.io**: a new extension browser with search, categories and bigger cards, richer extension pages, and a few picks on the front page.

## 0.8.0 · 2026-09-30

- **Extensions update on their own**: a fix to an extension reaches you within hours instead of waiting for the next pal release. Every build is signed and checked before it installs; one that fails to load is put back to the one before by itself, and Settings says what happened. Settings › Extensions › Update extensions automatically turns it off, for everything or per registry.
- **Find extensions where you look**: type a name in pal and an extension you don't have yet shows below your own results, Enter installs it and opens it. Games lists every game with the ones you haven't installed marked, and Enter installs and starts one. Settings › Extensions has a Browse section, and each extension a page with what it does, its pictures and where it came from.
- **Install, turn off and remove without a restart**: nothing else reloads when an extension comes or goes. Turn an extension off without removing it; Remove keeps its settings and data for a reinstall, Remove and forget clears them. A link, hotkey or row that points at an extension you don't have says so and offers to install it.
- **Registries**: anyone can publish a list of extensions (a signed file on GitHub Pages is enough, with a ready GitHub Action), and you add one in Settings › Extensions › Registries or from a link. Extensions from a folder or GitHub install from the same page.
- **Anonymous usage counts**: pal now counts installs, updates and which extensions get opened, with a random id and nothing about what you type or pick. Settings › General › Share anonymous usage turns it off; pal.cagdas.io/docs/usage lists exactly what is sent.
- **Settings › General** gains the switches for pal's own update check and for extension updates.
- **Coming next**: pal will ship with a smaller set of extensions and install the rest when you want them. This version notes which ones you use, so they stay installed when that happens.

## 0.7.2 · 2026-09-29

- **Privacy**: see which app has your camera, microphone or screen. A bar item appears only while one is in use, with a glyph for each on an amber band, and a click lists every app with what it holds and for how long. The app is named even when a helper or a command does the recording (`ffmpeg` in kitty reads kitty).
- **Store pictures in both themes**: every extension's screenshots, on pal.cagdas.io and in the Store palette, come in light and dark and follow your setting. The bar pictures show the item as the menu bar and sketchybar really draw it.
- **Argument fields**: fields a row asks for (a timer's duration and name) now show in the search bar; the search keeps its words whole beside them.
- **Files**: Open with… says Search apps over its list of apps.
- **Fixed**: a selected line in Diff no longer paints over its neighbours; Solitaire's first deal turns its cards in order; Bluetooth's device tiles and the AirPods glyph draw properly; three weather glyphs were one off (fog, snow, thunder); Images falls back to the next tool when pngquant turns a picture down; Slack's popover times fit; YouTube's publish date and Space's status line read cleanly, and Docker.raw is no longer a photo; settings are named by their label in hints ("Set Data API key"), not in backticks.

## 0.7.1 · 2026-09-27

- **Searches show what they have right away**: the fast part of a search appears at once and the rest joins below it, instead of the list waiting for the slowest part. Files lists name matches before the matches inside files, GitHub your own items before the rest, Gmail and WhatsApp messages before their pictures and contact names, Immich, GIFs and Spotify rows before their images, Maps your saved places before the lookup. The row you are on stays put while rows arrive.
- **Google Search results in the list**: with Show results set to As I type, the answer and the top five results join the list under the suggestions once you pause typing (one search per pause, none while you keep typing).
- **Fixed: focus after closing pal**: closing the panel sometimes left the keyboard with pal's invisible window, so typing did nothing until you clicked or switched Space. The app you were in gets it back now.
- **Sudoku**: quieter pencil marks, a clearer mistake count that shakes when one is added, undo takes back the mistake too, and the selected cell can be let go with a click.
- **Crossword**: the big panel scales the whole page, so the clues and lists grow with the grid.
- **For extension authors**: `ctx.partial(items)` shows rows while a slow `list` is still working (docs: Slow listings).

## 0.7.0 · 2026-09-26

- **Sudoku**: puzzles made on your Mac, a daily one per difficulty from Easy to Expert, graded by the techniques a person needs. Pencil marks without a mode: type a second digit over one you placed and the cell becomes notes, or right-click a pad key. Auto notes (C) keeps every cell's candidates up to date while you only take marks out, digit first (D) lights every cell a digit can still go, and hints come in three steps: where to look, why in plain words, then the move.
- **Crossword**: daily minis from Crosshare in the manner of the NYT Mini, and the Turkish papers' kare bulmaca (HaberTürk, Cumhuriyet, Sabah) with Turkish letters typed on any keyboard. Browse opens on every half-done puzzle.
- **Battery & Power**: one view of what drains the battery. Six hours of draw with the time on the charger shaded, what uses power now with the watts and why (CPU, wakeups, disk, network), and what used the battery today, this week and ever, in watt-hours, with the power watcher installed. The bar popover shows the last hour and the top four.
- **Google Search**: suggestions as you type, Tab to complete, a Wikipedia card for people and places, and up to three suggestions at the root when nothing on your Mac matched. Results from SerpApi, Brave Search or your own SearXNG with a key.
- **Dates and times in the calculator**: `3pm in tokyo`, `next friday`, `days until 25 dec`, `workdays until 25 dec`, `what week is it`, `@1759000000`, `3h20m + 45m`; Turkish month and day names work too.
- **Join a call from the top of pal**: the root's Now row shows your next event, and five minutes before a call it turns into a Join row (Enter joins).
- **Hide the clock** in every timed game (Sudoku, Crossword, Minesweeper, Solitaire, Typing): a setting, or T while playing. Your times still count.
- **Bigger game panels**: ⌘⇧F plays a game at 90% of the screen, ⌘⇧J in a small panel in the corner, and each game remembers how you left it.
- Animations always play, whatever the system's reduce motion setting says.

## 0.6.0 · 2026-09-25

- **Flashcards**: spaced repetition for the minute a build takes. A card on a stack: space flips it, → "Knew it" throws it right and ← "Didn't know" left (or drag it), and each answer says when the card comes back. Every answer is saved as you give it, so Escape at any moment loses nothing. Scheduled with FSRS, the algorithm Anki uses.
- **Short sessions** of ten cards with a summary: the words you missed, the new ones and any you mastered, and how much of everyday Spanish your words now cover. `d` drills the misses until they stick.
- **Learn Spanish out of the box** with Jeff Doozan's *6001 Spanish* (the most used words, each with an example sentence) and everyday phrases. Words come in both directions: recognise first, then type it, with a missing accent or article counted as close and shown where.
- **Any Anki deck works**: drop an `.apkg` into the packs folder, and its native audio plays on Tab. **Browse Anki Decks** searches AnkiWeb's shared decks right in pal, with ratings and sample cards, and Enter adds one.
- A daily goal and a streak, stats with a heatmap and the week ahead, ⌘E to fix a card's meaning, `?` for every key, and a row at the top of pal while cards are due.
- **Typing**: a monkeytype-style typing test. Time, word-count or zen tests with punctuation and numbers, a smooth caret, and a result with wpm, accuracy and a second-by-second chart; personal bests, a stats page and history, and an optional pace caret to race.

## 0.5.0 · 2026-09-25

- **Snake II**, the Nokia 3310's, pixel for pixel and step for step: the phone's screen, menus, levels, mazes, bonus creatures, tones and backlight, checked frame by frame against the real 3310 firmware. The top score sits in the title line, and a quick second turn is kept instead of lost (`queue_turns`, off plays exactly as the phone).
- **Yahtzee**: solo, thirteen rounds, every open category showing what it would score, full rules with the bonuses and Joker.
- **Minesweeper**: the classic board with right-click flags, chording, a pressed look while you hold, beginner to expert, best times.
- **Solitaire**: Klondike with real cards, drag and drop or one hand on the arrows and Enter, undo, draw 1 or 3, a win cascade.
- **Blackjack rebuilt** as a felt table with real cards dealt from a shoe, chips, clickable moves; totals update as each card turns over, and Enter stands mid-hand so a stray press never draws a card.
- **Games**: one row that lists every game you have, including ones installed from the store.
- **Every game plays one-handed** on the arrows and Enter, as well as with the mouse.
- **For extension authors**: a game can bring its own page (the `surface` view node), run in a sandboxed frame with keys, theme, storage and messages to the extension, and a standard card deck to use (docs: Game surfaces).
- **GitHub search is faster**, about 2 s instead of 4 to 7, and lists what involves you first; the search row shows it is still searching while a slow search is out.
- **Fixed**: an extension installed from the store could fail to load when it read its settings on start.

## 0.4.4 · 2026-09-24

- **Hide the pointer while it is idle**: Settings › Features › Mouse & Trackpad hides it in every app after a delay you choose (3 s by default), and the first move or click brings it back (macOS).
- **Keycast's cursor ring hides with the pointer**, so a hidden pointer never leaves a ring on screen.
- **Permissions survive updates**: every pal is now signed with the same certificate, so Accessibility, Input Monitoring and Full Disk Access stay granted across updates. Coming from 0.4.3 or older, grant them once more.

## 0.4.3 · 2026-09-24

- **Fixed**: installing an update from inside pal quit it and never started it again when pal runs at login; it now relaunches, and so does Restart pal.

## 0.4.2 · 2026-09-24

- **Fixed**: the Displays bar item showed an external monitor's brightness as 0% right after setting it. Some monitors (a Dell U2724DE here) drop most brightness reads, and pal now asks again instead of trusting a 0.

## 0.4.1 · 2026-09-24

- **Fixed**: Settings flagged Hue, Images and YouTube as needing setup when they did not; only what an extension marks required counts now.

## 0.4.0 · 2026-09-24

- **Settings › Features**: clipboard recording, text expansion, the switcher, the sidebar, keep below the bar, mouse and keycast are now built in, each a card with its switch, settings and command hotkeys.
- **Mouse & Trackpad**: a three-finger click or tap on the trackpad works as a middle click, and scrolling can be reversed per device and per axis (macOS).
- **Keep windows below the bar**: with a sketchybar strip over a hidden menu bar, windows that open, zoom or get dragged under it are moved clear of it.
- **Calculator variables**: define `name = value` lines under `[extensions.calc] vars`, use them in any calculation, and ask "1500 usd in salary" for hours, days, weeks, months.
- **Calculator shorthand**: `210k` means thousands everywhere, `m` and `b` mean millions and billions before a currency, and `$1.5k` reads as 1500 USD.
- **Search by palette name**: a word can match the palette a row lives in, so "gh pal" finds the repository and "tod estonia" finds the todo.
- **Settings reorganised**: the Extensions page leads with what needs you and what is in use, Palettes folded into it, and bar item settings live on Settings › Bar.
- **Smoother keycast ring**: the cursor ring is drawn natively and moves every display refresh, so it no longer trails a fast cursor.
- **Root order**: pal's own commands rank above System Settings ("sett" opens pal's Settings), and whatever is playing leads the empty root.
- **Quieter bar items**: GitHub's Pull requests count is your own PRs (review requests opt in with `review_requests`), and Sessions drops the ended count.
- **Fixed**: sliders in views now drag; the Settings window no longer opens doubled or clipped on a different-DPI display, or bounces when scrolled past its edges.
- **Fixed**: Slack and Translate no longer report a missing token or API key for an auth mode that does not use one; a reversed trackpad scroll's coast no longer flips direction.

## 0.3.0 · 2026-09-22

- **Typed arguments**: rows can take values right in the search bar (ssh's command, a timer's duration, a Slack status, a WhatsApp reply); Tab moves into the fields, Enter runs.
- **Window switcher**: a held chord (Windows suggests `alt+tab`, `cmd+tab` works too) switches windows on a tap and shows the list when held; macOS's App Switcher can move to another chord.
- **Sidebar**: an optional live palette docked to a screen edge, peeked from a thin strip, with numbered rows and cmd+N to pick (off by default, macOS).
- **Spaces palette**: lists every space with its apps and switches instantly on macOS; Hyprland, Sway and X11 too.
- **States and bar rules**: named variables (time, front app, network, idle, your own) that bar items can show or hide on, with per-item rules edited in Settings › Bar.
- **Settings › Shortcuts**: every global key in one place, with a filter, Add Shortcut, and a warning when a chord is bound twice.
- **Permissions are asked when a feature needs them**, never at launch, with a card from pal explaining why before the system prompt.
- **New extensions**: Sessions (Claude Code, Codex and Copilot CLI sessions), Stats (CPU, memory, disk, network bar items), Keycast, Keep Awake, Displays, Diff, Turkish, Immich, Grafana, Odak, Theater.
- **Finder selection**: a Selected in Finder row on the empty root, a Finder Selection palette, and Quick Look over marked rows.
- **Bar appearance**: per-item icons (including images), badge colour, opacity, sizes, and a Show select to keep an item on the strip muted when it has nothing.
- **More per extension**: mute GitHub PRs and issues, Spotify Add to playlist, a glyph per Wi-Fi network, calendar minutes left in a running meeting, Wi-Fi joins with a password.
- **Fixed**: panel and popover blur now shows what is really behind them; popover rows open the right item; removed script palettes leave the root; Gmail links open the right account.

## 0.1.0 · 2026-09-17

- **One search over everything**: apps, windows, files, bookmarks, clipboard history, emoji, system commands and every palette answer one query, ranked by what you pick.
- **Inline answers**: calculations, currency, units, time zones, colours and paths answer at the root; a query nothing matches falls back to the web, a quicklink or a palette.
- **A hundred-odd palettes in fifty-five extensions**, from Clipboard History and Window Management to GitHub, Slack, Gmail, Spotify, Hue, Docker, Obsidian, 1Password, Home Assistant and a few games.
- **The bar**: extensions put items on the menu bar or sketchybar (GitHub, Now Playing, calendar, timer, battery, weather and more), each with a popover to act from.
- **Extensions in TypeScript**: one directory with a manifest and an `index.ts` gets rows, actions, forms, drawn views and bar items; `pal install` adds more from the store or GitHub.
- **Zero-code tier**: a data file or a shell script becomes a palette.
- **Several accounts of one extension**, such as a personal and a work Gmail, each with its own settings.
- **One TOML config file**: the Settings window writes it, hand edits apply live, secrets go to the keychain, and a theme file recolours every window.
- **Scriptable from outside**: every action is a `pal` command and a `pal://` link, usable from a shell, a keybind, a browser or Shortcuts; `pal pick` works as a picker for scripts.
- **Window management** with 20 layouts and per-item hotkeys, plus snippets with text expansion and quicklinks.
- **macOS and Linux**: a dmg for Apple silicon and Intel, an AppImage and a deb, with a tray icon, launch at login and built-in updates.
