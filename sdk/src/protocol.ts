// The contract: what an extension implements (`Extension`, `Palette`, what
// `list` answers and `pick` returns) and the wire shapes of the Rust core
// <-> extension host stdio link. One file so both sides compile against it.
//
// PROVISIONAL: pal is unreleased (0.x) and these shapes still move. What
// is marked provisional below is likelier to move than the rest.
//
// Versioning is `PROTOCOL`, not the package version: an integer that goes
// up when a change to this contract, the SDK or the host breaks extensions
// built before it, or adds what extensions built after it rely on (a new
// SDK export, an Effect field an older app ignores wrongly). A package is stamped with the `PROTOCOL` it was built
// against (`pal.json` `protocol`, written by `pal-pack`), and a host runs
// the packages whose stamp is in `[PROTOCOL_MIN, PROTOCOL]`, skipping the
// rest (docs/registry.md, "Protocol"). `pal_core::registry` carries the
// same two numbers, kept equal by a test.
//
// The wire: one JSON object per line, both directions. Both sides send
// requests: the core asks the host to `list`/`pick`/`detail`/`view`, the
// host asks the core for a capability with a `core/<capability>.<fn>`
// method (`core/clipboard.list`), and each answers on its own output. A
// line is classified by shape alone: a `method` makes it a request (with an
// id) or a notification (without); no `method` makes it a response. Each
// side numbers its own requests, so ids only have to be unique per
// direction. An extension never sees these three envelopes; they are here
// for a host or a test harness.

/** The protocol a package is built for; bumped by a change that breaks extensions built before it, or that extensions built after it rely on (docs/registry.md). Equal to `pal_core::registry::PROTOCOL`. 2: `preview`, `ignoreStore`, `Effect.show.actions`. 3: the detail header (`Detail.caption`, `title`, `chips`, `stats`). 4: controls (`controls`, `Extension.controls`, `Manifest.controls`, the control view components). 5: accounts (`leaderboard`, `account`, `storage.onChange`, the kit's `score`, `leaderboard`, `account`, `signIn`, `storage.onChange`, `Manifest.sync` and `leaderboards`). 6: `each` in a sync object rule (`SyncObjectRule`). 7: replays (`leaderboard.post`'s `replay`, `leaderboard.replay`, `LeaderboardRow.replay`, the kit's `score` with `{ replay }` and `replay`). 9: the `outputs` control (`OutputsState`, its ops, `outputsRow`); `tabs.pause`, the media probe's `position`. 10: a segment's picture (`BarSegment.icon` as `{ image }`) and its own click (`segment:<id>`). 11: `background: "subtle"` and a band behind an item's segments; template pictures tinted on sketchybar. */
export const PROTOCOL: number = 11;
/** The oldest package protocol this SDK and host still run. Equal to `pal_core::registry::PROTOCOL_MIN`. */
export const PROTOCOL_MIN: number = 1;

/** A request on the wire: the sender's own `id`, echoed by the `Response`. */
export type Request = { id: number; method: string; params?: unknown };
/** The answer to a `Request`: `result` on success, else `error` (a message). */
export type Response = { id: number; result?: unknown; error?: string };
/** A request without an id: nothing answers it (`host/ready`, `settings/changed`). */
export type Notification = { method: string; params?: unknown };

/**
 * Right-aligned on a row: a run of `text`, a `tag` (a badge, `color` from
 * the tag palette, `TagColor`), a `date` (an ISO string or unix ms) the
 * UI shows relative ("3 h ago"), or `keys` (a shortcut, "cmd+shift+c")
 * drawn as key caps.
 */
export type Accessory = { text: string } | { tag: string; color?: string } | { date: string | number } | { keys: string };

/** One line of the detail pane's metadata list: a `label` with a `value`, tags, or a link. */
export type Metadata = {
  label: string;
  value?: string;
  tags?: { text: string; color?: string }[];
  link?: { text: string; href: string };
};

/** Side pane: markdown (no raw HTML; `icon://` images work) over a metadata list. */
/**
 * The detail pane. `markdown` over `metadata` (label/value lines); a
 * thing with a name and a state (a pull request, an event, a file) can
 * lead with a header instead of saying it all in the table: `caption`
 * (a small line on top: where it lives), `title` (the thing, in the
 * design's display type), `chips` (its state, as tags) and `stats` (the
 * few numbers that matter, large: `+184` added). Protocol 3: a build that
 * uses them is offered only to an app that draws them, so what the header
 * says need not be repeated in the metadata.
 */
export type Detail = { caption?: string; title?: string; chips?: { text: string; color?: TagColor | `#${string}` }[]; stats?: DetailStat[]; markdown?: string; metadata?: Metadata[] };
/** One of a detail's large numbers: the `value` as shown (`+184`, `6`), its `label` under it, `color` for a sign (`success`, `destructive`) or a tag colour. */
export type DetailStat = { value: string; label: string; color?: TagColor | "success" | "destructive" };

/**
 * A glyph/emoji/hex string, `{ app }` for an application's own artwork (the
 * `.app` bundle or `.desktop` file), or `{ image }` for a url the webview can
 * load (an `icon://` one from `api.ts`, or any http(s) url). `template` is
 * for a bar item on the macOS menu bar: the image is a mask the system tints.
 */
/**
 * A brand tile (`tile()` in icon.ts): a rounded square in one of the twelve
 * brand colours, or a product's own `#rrggbb`, with a mark in `fg` (white
 * by default). `box` is an svg mark's viewBox side (16 by default; a
 * Simple Icons path is 24). `badge` is one or two characters in its corner
 * (an instance's mark, docs/design/instances.md).
 */
export type TileIcon = { tile: ({ glyph: string; svg?: undefined } | { svg: string; glyph?: undefined }) & { bg: TileColorName | `#${string}`; box?: number; fg?: `#${string}`; badge?: string } };
/** A glyph in a colour: a brand name, or a hex colour of the extension's own. */
export type TintedIcon = { glyph: string; color: TileColorName | `#${string}` };
export type TileColorName = "red" | "orange" | "amber" | "green" | "teal" | "cyan" | "blue" | "indigo" | "violet" | "pink" | "slate" | "ink";
export type Icon = string | { app: string } | { image: string; template?: boolean } | TileIcon | TintedIcon;
/** What a palette's or an extension's own icon may be: the string forms, or a tile. */
export type OwnIcon = string | TileIcon;

/**
 * One row, what `list` answers. Only `id` and `name` are required. The
 * core indexes and ranks rows by `name`, `subtitle` and `keywords`, and
 * by the palette's own names for a word the row itself does not have
 * (`tod estonia`); the UI draws the rest. Keys beyond these ride through the core untouched
 * and come back on nothing: `pick` gets the `id`, so keep what a pick
 * needs in your own table, keyed by it.
 */
export type Item = {
  /** Stable across listings: frecency and the cursor are keyed by it. Unique within the palette. */
  id: string;
  name: string;
  subtitle?: string;
  icon?: Icon;
  keywords?: string[];
  /** An item with a url and no icon gets the site's favicon. */
  url?: string;
  /** Right-aligned on the row; the UI derives none when absent. */
  accessories?: Accessory[];
  /** The detail pane's content; the UI derives a generic one when absent. */
  detail?: Detail;
  /**
   * First is primary (Enter), second secondary (Cmd+Enter), all in the
   * action panel. Omitted: the palette's `actions`, else one default "Open"
   * action, `pick(id)` with no action id. Empty: an inert row (a hint).
   */
  actions?: Action[];
  /**
   * Typed arguments (Raycast's command arguments): while the cursor rests
   * on the row, the search bar draws a field per argument after the
   * query; Tab moves into them, Escape back, and Enter runs the row as it
   * always does, with what was typed as `ctx.values` by id (a string
   * each; a `select`'s option id; an optional one left empty is `""`). A
   * `required` one left empty marks its field and runs nothing. Which
   * actions take them: those marked `args: true`, else the primary; the
   * rest run bare, so an Open never waits on a Send's text. A pick that
   * arrives without `values` (a bare `pal run`, an item hotkey, a script)
   * is the extension's to handle: answer `{ form }` for the same fields
   * (`argsForm`), or run with the defaults.
   */
  args?: Arg[];
  /** Tab puts this text in the search box (a suggestion completed into the query, which then lists again); without it Tab does what the level says (a filter, a mark). */
  complete?: string;
  /**
   * This row is the answer to what was typed (a sum, the weather now, a
   * translation): the list draws it as a headline, taller, the name in the
   * display type and the subtitle under it. One per palette, first in it.
   * An app that predates it draws a plain row, so nothing depends on it.
   */
  hero?: boolean;
  /**
   * Nothing here waits on the user (a read conversation, a done task): the
   * list draws its name and subtitle faint, so the rows that do want
   * attention stand apart. An app that predates it draws a plain row.
   */
  quiet?: boolean;
  /**
   * Anything else rides along untouched (the core keeps unknown keys, the
   * UI ignores them). For a field of your own, a future version of the
   * shape cannot collide with; `pick` does not get it back.
   */
  [extra: string]: unknown;
};

/** One typed argument of a row (`Item.args`): `placeholder` is its label in the bar; `required` refuses an empty one; `select` draws its `options`; `number` takes digits; `password` is drawn masked. `default` prefills. */
export type Arg = { id: string; placeholder: string; kind?: "text" | "number" | "select" | "password"; options?: { id: string; title: string }[]; required?: boolean; default?: string };

/**
 * One thing a row can do. The first in `Item.actions` runs on Enter, the
 * second on Cmd+Enter, all of them from the action panel (Cmd+K). In a
 * `View`, the same shape lists what a key does.
 */
export type Action = {
  id: string;
  title: string;
  /**
   * "cmd+shift+c": lower-case, "+" joined; cmd is the platform's primary
   * modifier. Bare keys in a view with `keys: "actions"`: a letter, a digit,
   * a symbol as typed (`#`, `+`, `-`, `=`), `space`, `backspace`, `delete`,
   * `tab`, `up`/`down`/`left`/`right`; `shift+up` and the other shifted
   * arrows and `shift+tab` reach a view as combos (a shifted arrow with no
   * action of its own runs the plain arrow's).
   * An array lists alternatives (`["up", "k"]`): any of them runs the
   * action, the panel draws the first and the rest faintly.
   */
  shortcut?: string | string[];
  style?: "destructive";
  /** Ask first; the question shown, with the action's title as the go-ahead. A `multi` action run over marked rows gets "On 3 selected rows" under it, so a question worded for one row still says how many it touches. */
  confirm?: string;
  /** Takes the row's `Item.args` (`ctx.values`); when any action says so, only those do, else the primary does. */
  args?: true;
  /**
   * Works on several rows at once: with rows marked (cmd+click, shift+click
   * for a range, shift+↑↓, Tab or `x` in a `multi` palette) the action
   * panel lists only the actions that say so and that every marked row
   * carries (by id), and Enter runs the first over the marked rows as one
   * `pick` whose `ctx.ids` is every marked id (`id` is the first). An
   * action without it is single-row only. Give a row every action that
   * may apply to a mix (a read message's "Mark as unread" and an unread
   * one's "Mark as read" both, the one that does not apply `hidden` is not
   * enough: hidden ones never run over marks), or the mix offers neither.
   * A view's rows are marked the same way when drawn with `NodeBase.mark`.
   */
  multi?: true;
  /**
   * Routes its key, is never listed: not in ⌘K, not in the footer, and not
   * one of the Enter / ⌘Enter pair (those are the first two listed). Needs
   * a `shortcut`, else nothing could reach it (`checkView` refuses one
   * without). Wordle's letters: 26 actions that would swamp the panel.
   */
  hidden?: true;
};

// ---- view: a declarative render tree -------------------------------------
// A level the UI draws from a small fixed vocabulary, never HTML: a game
// board, a dashboard, a card. The extension sends a tree, the UI renders it
// with the tokens; a pick from it carries an action id and usually answers
// with a new tree. `view.ts` (`checkView`) checks a tree before it goes out.

/** The tag palette (`--pal-tag-*` in the app's tokens): what a badge, a tag accessory, a text node, a tile or a progress bar may be coloured. */
export type TagColor = "grey" | "blue" | "green" | "amber" | "red" | "violet" | "pink" | "teal";

/**
 * A colour of the extension's own, as `#rgb`, `#rgba`, `#rrggbb` or
 * `#rrggbbaa` (`HEX_COLOR` in view.ts): a `tile` painted with it takes
 * black or white ink by contrast, and a translucent one shows a checker
 * through. Only hex: what a tile or a gradient stop is filled with never
 * needs another notation, and the app has no colour parser.
 */
export type HexColor = `#${string}`;

/** One linear gradient of a `gradient` node: `stops` (hex colours, evenly spread) along `direction`. */
export type GradientLayer = { stops: HexColor[]; direction?: "right" | "down" | "up" | "left" };

/**
 * How a keyed node comes, goes and moves. `enter` runs when the node first
 * appears (its key was not in the previous tree): `fade`, `slide-up` (the
 * brief's rise, `--pal-motion-slide`, 6 px) and its siblings `slide-down`,
 * `slide-left`, `slide-right` (the node arrives from that side), `flip`
 * (a horizontal unfold, for a card turning over), `pop` (a scale from
 * 0.8, for a merged tile or a typed letter). `exit` when its key leaves:
 * `fade` (the default) or `none` (gone at once; a face-down card replaced
 * by its face). `delay` staggers the entrance in steps of `--pal-dur-fast`
 * (0..8), so a deal lands one card at a time. `move`: when the key was in
 * the previous tree at another place (another cell, another parent), the
 * node slides from its old box to its new one (`--pal-motion-move`)
 * instead of entering, and the old place shows nothing of it; a 2048 tile
 * keyed by its id slides across the board. A `move` key must be unique in
 * the whole tree, not only among its siblings (`checkView` refuses two).
 * Durations and easings are the tokens'.
 */
export type Transition = {
  enter?: "fade" | "slide-up" | "slide-down" | "slide-left" | "slide-right" | "flip" | "pop";
  exit?: "fade" | "none";
  delay?: number;
  move?: true;
};

type NodeBase = {
  /**
   * Stable across trees: the UI animates a node whose key is new and one
   * whose key is gone (`Transition`), and keeps the DOM of one that stays.
   * Unique among siblings. Without one a node is matched by position.
   */
  key?: string;
  transition?: Transition;
  /**
   * A click (a tap) on the node runs the view action with this id, as
   * its key would: the node draws as a control (a pointer, a hover lift).
   * The id must be one of the view's `actions` (`checkView`); a `hidden`
   * action reached this way needs no shortcut. A room tile that toggles
   * the room, a keycap that runs what it names.
   */
  action?: string;
  /** Draws the node as the one the keys are on: an accent ring on its box. One per view is the idea (a cursor), not a rule. */
  selected?: true;
  /**
   * The id of the row this node draws (a message, a notification): the
   * shell can mark it, as it marks a palette's rows. Cmd+click toggles it,
   * shift+click marks the range to it, a shifted arrow marks the cursor's
   * row (the `selected` node carrying `mark`) and the one the arrow's
   * action moves to. Marked nodes draw a tint and a check; while any is
   * marked only the view's `Action.multi` actions are listed (hidden ones
   * still route their keys), and one runs with every marked id in
   * `ctx.ids` (a bar item's `BarCtx.ids`), the marks then dropped. Ids
   * gone from the next tree drop out of the marks. Unique per view.
   */
  mark?: string;
  /** In a `View.touch` tree, on a stack: what swiping it to the `right` or the `left` runs, drawn under it as the finger moves it. */
  swipe?: { right?: Swipe; left?: Swipe };
  /** In a `View.touch` tree: the action a long press runs, which should move the view's cursor to this node's row; the actions panel then opens under that action's title. */
  hold?: string;
};

/** One side of `NodeBase.swipe`: the action it runs, what is said under the node (`title`, a glyph of the symbols font) and on which colour. */
export type Swipe = { action: string; title: string; glyph?: string; color?: TagColor };

/** Spacing in steps of the 4 px grid (`--pal-space-1..6`); 0 is none. */
export type Space = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/**
 * One node of a `View.tree`, by `type`. A node of a type the app does not
 * know is skipped (not an error), so a newer extension still draws on an
 * older app. Every node may carry `key` and `transition` (`NodeBase`).
 * Provisional: node types get added; fields of the ones here stay.
 */
export type ViewNode =
  /**
   * A flex box. `grow` takes the free space along its parent; `minHeight`
   * (px) holds a row's height while its keyed children come and go.
   * `surface` paints it: `sunken` (`--pal-bg-sunken`, a well behind a
   * board) or `elevated` (`--pal-bg-elevated` with a hairline, a card
   * behind stats), or a hex colour of the extension's own (`HexColor`,
   * alpha allowed: the box is that colour, the ink black or white by
   * contrast once it is opaque enough (alpha over 0.5) and the panel's
   * otherwise, so a faint tint keeps the panel's text; a room tile in
   * the room's colour); `radius` rounds it (`--pal-radius-tile`). A
   * surface without `padding` sits flush against its children, so give
   * it some. `flex` is a weight: the stack takes that share of its
   * parent's free space against its `flex` siblings (`flex: n 1 0`), so a
   * row of weighted stacks divides the width in proportion without px
   * arithmetic, whatever the panel's width; `width` and `height` (px)
   * make it a box of that size. A weighted or sized stack clips what
   * does not fit (a label in a cell), as a `tile` does. A treemap is a
   * `height` board of `flex` strips of `flex` boxes. `scroll`, on a row:
   * wider than its room it scrolls sideways instead of shrinking (a strip
   * of chips under a finger).
   */
  | (NodeBase & { type: "stack"; direction?: "row" | "column"; gap?: Space; padding?: Space; align?: "start" | "center" | "end" | "stretch"; justify?: "start" | "center" | "end" | "between"; grow?: boolean; flex?: number; width?: number; height?: number; minHeight?: number; surface?: "sunken" | "elevated" | HexColor; radius?: boolean; scroll?: true; children: ViewNode[] })
  /**
   * One run of text. `style`: `title` (15 px semibold), `body` (13 px),
   * `muted` (13 px, muted colour), `mono` (12 px mono), `number` (tabular
   * figures, semibold), `glyph` (the bundled symbols font, so a Nerd Font
   * glyph draws in a popover or a card; the value is the glyph, alone or
   * with a few characters). `size`/`weight`/`color` refine it: colours are
   * the tag palette plus `accent`, `success`, `destructive`, `muted`, `faint`.
   * `width` fixes the run's width in px (a column of labels that line up),
   * `minWidth` only its least; `align` places the text inside that width.
   * `lines` ends the text with an ellipsis after so many, whatever its
   * room is, and in a row takes the free space.
   */
  | (NodeBase & { type: "text"; value: string; style?: "title" | "headline" | "body" | "muted" | "mono" | "number" | "glyph"; weight?: "regular" | "medium" | "semibold"; size?: "xs" | "sm" | "md" | "lg" | "xl"; color?: TagColor | "accent" | "success" | "destructive" | "muted" | "faint"; width?: number; minWidth?: number; align?: "start" | "center" | "end"; lines?: number })
  /** An `icon://` url or a `data:image/...` the extension produced (an SVG it drew); anything else is not shown. Sized in px. `dot` is a small filled circle on the bottom-right corner in that colour, ringed by the panel: an avatar's presence (green active, grey away, red do not disturb). */
  | (NodeBase & { type: "image"; src: string; width?: number; height?: number; mask?: "circle" | "rounded"; alt?: string; dot?: TagColor })
  /**
   * A rounded box of `width` by `height` px with `text` centred in it and
   * `sub` small under the text, drawn with the tokens so it follows the
   * theme: a game tile, a keycap of an on-screen keyboard, a stat. `color`
   * is the tag palette plus `neutral` (the panel's own greys, the default)
   * and `accent`, or a hex colour of the extension's own (`HexColor`:
   * the box is that colour whatever the `fill`, the ink black or white
   * by contrast, a translucent one over a checker); `fill` is `solid`
   * (the colour, ink on it), `soft` (the colour's tint, the colour as
   * ink; the default) or `outline` (a hairline, no fill). The text is
   * tabular and gets heavier as the box grows, and shrinks to fit its
   * length.
   */
  | (NodeBase & { type: "tile"; width: number; height: number; text?: string; sub?: string; color?: TagColor | "neutral" | "accent" | HexColor; fill?: "solid" | "soft" | "outline" })
  /**
   * A box of `width` by `height` px painted with CSS linear gradients,
   * for a colour picker's hue strip or its saturation/value plane: `fill`
   * is a hex colour under everything, each layer's `stops` are hex
   * colours (alpha allowed, `#ffffff00`) spread evenly along `direction`
   * (`right`, the default, `down`, `up`, `left`), in paint order, so a
   * later layer composites over an earlier one. The classic plane is
   * exactly `fill` the pure hue, then `#ffffff` to `#ffffff00` rightwards,
   * then `#000000` to `#00000000` upwards. `marker` is a ring at that point
   * (fractions 0..1 of the box, `x` along, `y` down), drawn to read on any
   * colour. The corners take the tile radius.
   */
  | (NodeBase & { type: "gradient"; width: number; height: number; layers: GradientLayer[]; fill?: HexColor; marker?: { x: number; y: number } })
  /** A tag, as on a row. */
  | (NodeBase & { type: "badge"; text: string; color?: TagColor })
  /** A hairline across the stack (vertical in a row). */
  | (NodeBase & { type: "divider" })
  /** Free space, or `size` px of it. */
  | (NodeBase & { type: "spacer"; size?: number })
  /** A bar filled to `value` (0..1); `width` in px, else it takes the free space; `color` from the tag palette or a hex colour of the extension's own, else the accent. */
  | (NodeBase & { type: "progress"; value: number; width?: number; color?: TagColor | HexColor })
  /**
   * A level the user sets: a track filled to `value` (0..1) with a round
   * thumb at the fill's end, `width` px (else the free space), `color`
   * as for `progress`. Drawn as a control (`role="slider"`); it moves by
   * the view's own keys (an action per step) and, with `action`, a
   * click on it runs that action with the clicked fraction as
   * `ctx.values.value` ("0.62"). A volume, a brightness.
   */
  | (NodeBase & { type: "slider"; value: number; width?: number; color?: TagColor | HexColor; label?: string })
  /** A switch pill, `on` or off, in the accent (or `color`); with `action` a click flips it through that action. A room's power, a setting. */
  | (NodeBase & { type: "switch"; on: boolean; color?: TagColor; label?: string })
  /** A shortcut as key caps, in the `Action.shortcut` spelling (`h`, `cmd+k`, `up`). */
  | (NodeBase & { type: "keycap"; keys: string })
  /**
   * The extension's own page (docs/design/game-surface.md): an
   * HTML file of the extension's (`src`, relative to its folder, no `..`)
   * run in a sandboxed frame that fills the view body. The page includes
   * `/__pal/surface.js` and talks to the extension through `window.pal`
   * (`Palette.onMessage`, `surface.post`); a view action picked goes to
   * the page (`pal.onAction`), not to `pick`. One per view.
   */
  | (NodeBase & { type: "surface"; src: string });

/**
 * A view level: the search input is hidden, the body is `tree`, the footer
 * shows the first action and "Actions ⌘K", ⌘K lists `actions` with their
 * keys (those not `hidden`). `keys: "actions"`: a bare key runs the action
 * carrying it as its `shortcut` (`h`, `space`, `backspace`, `+`, `up`);
 * Enter is always the first listed action, ⌘Enter the second, Escape
 * always leaves. A pick from the view is `pick(id, action, ctx)` with this
 * `id` (default `view`) and the action's id; answering with a new
 * `{ view }` replaces the level's tree, so the loop is key, pick, tree.
 * Keys pressed while a pick is on its way queue (four at most) and run
 * against the tree the reply brings, so fast typing loses nothing; the
 * queue is dropped when the level changes. An action id may not start
 * with `pal:` (the shell's own). `input` turns the search row into a text
 * field the view reads on Enter (`ViewInput`). `follow`: the level opens
 * scrolled to its end, and a new tree keeps it there while the reader is
 * at the end (a chat whose newest message is last); scrolled up, it is
 * left alone. An app before it opens the level at the top.
 */
export type View = { tree: ViewNode; actions: Action[]; title?: string; id?: string; keys?: "actions"; input?: ViewInput; follow?: true; touch?: ViewTouch };

/**
 * The view as a touch screen draws it (pal in a phone's browser, or inside
 * another site there), where a finger has no keys, no hover and no cursor:
 * `tree` in place of `View.tree`, laid out to whatever width the screen has
 * (`flex` and `lines` rather than px widths), its rows 44 px or taller, a
 * tap running what Enter would. `actions` are the ones only this tree's
 * nodes run (never listed, no shortcut needed). `bar` names up to three
 * actions, the view's or these, drawn as buttons along the bottom (`glyph`,
 * one of the symbols font before the title) in place of the footer; without it
 * there is no footer, and the title row has a "…" that opens the actions. A view without `touch` is
 * drawn as it is, scaled to the screen, with larger targets. A push of a
 * tree alone (`{ tree }`) brings its own `touch`, or the view has none. An
 * app before it ignores the field.
 */
export type ViewTouch = { tree: ViewNode; actions?: Action[]; bar?: { action: string; glyph?: string }[] };

/**
 * A line of text the view asks for (`View.input`): while it is set the
 * search row is a text field holding `value` (the caret at its end,
 * focused) in place of the title, typing goes there and bare keys are
 * typing, not actions (a modifier combo still runs its action). Enter
 * picks the `submit` action with the text as `ctx.values.input`, Escape
 * picks `cancel` (or leaves the level when there is none); answer either
 * with a tree without `input` to close the field, or with one to keep it
 * (its `value` replaces the text only when it differs from the previous
 * tree's). Both ids must be actions of the view. A picker opens the field
 * from a hidden action on the first digit typed and answers with the
 * digit as `value`, so typing a notation starts without a mode key.
 */
export type ViewInput = { value?: string; placeholder?: string; submit: string; cancel?: string };

/** What re-asks an open view or re-lists an open palette (`Palette.on`): a track or player change, wake from sleep, the network back, the panel shown with the level kept, a copy recorded by Clipboard history. */
export type ViewTrigger = "media" | "wake" | "network" | "show" | "clipboard";

/**
 * Which view a push or a lifecycle notification is about: a view
 * palette's level (`palette`), or a bar item's own `{ view }` popover
 * level (`bar`, the item's id); one of the two. `id` is the `View.id`
 * the tree carries (`view` when it sets none): a palette whose view
 * answers to several things (Hue's light view, one per light) tells
 * them apart by it. `compact` on a notification: the level is in the
 * bar popover.
 */
export type ViewTarget = { extension: string; palette?: string; bar?: string };
/** `view/shown` and `view/hidden`, core to host: a view level came on top of a window, or left it (popped, covered, the window hidden). */
export type ViewShown = ViewTarget & { id: string; compact?: true };
/**
 * `core/view.update` (host to core) and `pal://view` (core to page): a
 * new tree for the open level. `spec` is a whole `View` (its actions,
 * title, keys and input replace the level's) or `{ tree }` alone (the
 * tree replaced, the rest kept). Dropped by the core, with one log line,
 * while no such level is open; `id` narrows it to the level whose
 * `View.id` matches.
 */
export type ViewUpdate = ViewTarget & { id?: string; spec: View | { tree: ViewNode; touch?: ViewTouch } };
/**
 * `core/view.post` (host to core) and `pal://view` (core to page): a
 * message for the page of the open level's `surface` node, as the kit
 * reads it (`{ pal: "message", data }` from `surface.post`, `{ pal:
 * "settings", data }` from the host). Dropped like an update while no
 * such level is open.
 */
export type ViewPost = ViewTarget & { id?: string; msg: { pal: "message" | "settings"; data: unknown } | { pal: "storage"; key: string; value: unknown } };
/**
 * `window.pal` in a game surface's page, as the kit sets it
 * (`/__pal/surface.js`, docs/design/game-surface.md). A page's TypeScript
 * declares it from the type alone: `import type { SurfaceKit } from
 * "@zcag/pal"; declare const pal: SurfaceKit;`. Every `on*` returns its
 * unsubscribe.
 */
export type SurfaceKit = {
  /** To the palette's `onMessage`; resolves with what it returned (undefined for nothing), rejects with what it threw. */
  send(msg: unknown): Promise<unknown>;
  /** What the extension pushes with `surface.post`. */
  on(fn: (msg: any) => void): () => void;
  /** A view action picked from ⌘K or the footer, or its key pressed outside the page. */
  onAction(fn: (id: string) => void): () => void;
  /** The extension's own storage (`storage` in this SDK, the same file); `set` of null or undefined removes the key. */
  storage: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
    /** A value sync brought in (merged, or from another device): `(key, value)`, value null when removed. Keep it rather than overwrite it with older state. */
    onChange(fn: (key: string, value: unknown) => void): () => void;
  };
  /** The extension's resolved settings, and every change after the first ask. */
  settings(): Promise<Record<string, unknown>>;
  onSettings(fn: (settings: Record<string, unknown>) => void): () => void;
  /** The view's title line ("Your turn"); "" for the view's own. */
  title(text: string): void;
  /** The scheme after a flip (the tokens and `data-theme` are set already). */
  onTheme(fn: (scheme: "light" | "dark") => void): () => void;
  /** The panel shown again, or hidden (pause the loop). */
  onShown(fn: () => void): () => void;
  onHidden(fn: () => void): () => void;
  /** The first frame is drawn: the app reveals the page. */
  ready(): void;
  /** Post a score to a declared board (`Manifest.leaderboards`); offline it is queued. `{ replay }`: the game's record of it (protocol 7). */
  score(board: string, value: number, opts?: ScoreOptions): Promise<ScoreResult>;
  /** Read a board. */
  leaderboard(board: string, opts?: LeaderboardQuery): Promise<Leaderboard>;
  /** A board row's replay (`row.replay`; protocol 7: older apps have no `replay`). */
  replay?(board: string, key: string): Promise<ReplayData>;
  /** Whether the user is signed in, and their handle. */
  account(): Promise<AccountInfo>;
  /** Open the sign-in (Settings › Account in the app, the sheet on play.cagdas.io). */
  signIn(): Promise<void>;
};

// ---- form: a prompt with fields --------------------------------------------
// An effect that asks: the UI pushes a form level drawn from these fields,
// Enter submits it as a pick carrying the values, Escape leaves. The
// extension answers that pick like any other, or with another `form`
// carrying `errors` to show the same form again with the messages.

/**
 * One field. `id` is the key in `ctx.values`; `default` is the initial
 * value (a string, a boolean for a checkbox); `required` blocks the submit
 * while the field is empty (or, for a checkbox, unticked) with a message
 * under it; `description` is a line of help under the field.
 */
export type FormField = { id: string; label: string; placeholder?: string; required?: boolean; description?: string } & (
  | { kind: "text"; default?: string }
  | { kind: "textarea"; default?: string }
  | { kind: "password"; default?: string }
  | { kind: "select"; options: { id: string; title: string }[]; default?: string }
  | { kind: "checkbox"; text?: string; default?: boolean }
);

/** What `ctx.values` carries on the submit: a string per field, a boolean per checkbox. */
export type FormValues = Record<string, string | boolean>;

/**
 * A form level. The submit is `pick(id, submit.id, { values })` with this
 * `id` (default: the id of the row the form came from) and the values by
 * field id. `cancel` is the cancel button's label ("Cancel"). Answer the
 * submit with `{ form }` again, `errors` set by field id, and the form
 * stays with the messages under the fields (the typed values kept); any
 * other effect closes it and runs as from a row (`keep` lists again,
 * `toast` shows over the list, nothing hides).
 */
export type Form = { id?: string; title: string; fields: FormField[]; submit: { id: string; title: string }; cancel?: string; errors?: Record<string, string> };

/** `pal_core::windows::layout::Layout`, the wire names. */
export type WindowLayout =
  | "left_half" | "right_half" | "top_half" | "bottom_half"
  | "left_third" | "center_third" | "right_third" | "left_two_thirds" | "right_two_thirds"
  | "top_left_quarter" | "top_right_quarter" | "bottom_left_quarter" | "bottom_right_quarter"
  | "maximize" | "almost_maximize" | "maximize_height" | "maximize_width" | "center" | "reasonable_size"
  | "larger" | "smaller" | "move_left" | "move_right" | "move_up" | "move_down"
  | "next_display" | "previous_display" | "fullscreen" | "minimize" | "unminimize" | "restore";

/**
 * `pal_core::windows::layout::Options`: the knobs, all optional (gap 0,
 * 90%, 60%, `step` 32 px per move). `cycle`: a half or a third applied to
 * a window already at that frame steps to the next size of its family
 * (left half, then left two thirds, then left third, then the half
 * again), the way Rectangle's repeated keypress does.
 */
export type WindowLayoutOptions = { gap?: number; almost_maximize_percent?: number; reasonable_size_percent?: number; step?: number; cycle?: boolean };

/** The `layout` effect's payload and `windows.layout`'s params, one shape. */
export type WindowLayoutRequest = WindowLayoutOptions & { name: WindowLayout; id?: string };

/**
 * What `pick` returns and the shell acts on. `copy` and `open` run in the
 * core; the window hides afterwards unless `keep` or `toast` is set (a
 * toast needs the window). Any other object hides too.
 */
/**
 * `Effect.copy` with options. `concealed`: the text is marked for
 * clipboard managers to skip (`org.nspasteboard.ConcealedType` on macOS,
 * the KDE password-manager hint on Linux) and never enters pal's own
 * history: for a password, a one-time code, a token. `clear_after`: seconds
 * after which the previous clipboard is put back (or the clipboard emptied)
 * if the secret is still on it; the HUD then says "Copied, clears in N s".
 * Only meaningful with `concealed`.
 */
export type CopyText = { text: string; concealed?: boolean; clear_after?: number };

export type Effect = {
  /** Text onto the clipboard ("Copied" in the HUD once the panel hides), or a `CopyText` for a secret. */
  copy?: string | CopyText;
  /** The files themselves onto the clipboard (file URLs on macOS, `text/uri-list` on Linux); "Copied" in the HUD like `copy`. A backend that cannot take a file list makes the pick a failure toast. */
  copy_files?: string[];
  /** A url or a path, given to the OS opener; a list opens each in order (a `multi` action's marked rows: `{ open: rows.map((r) => r.url) }`). */
  open?: string | string[];
  /**
   * Hide, then paste into the app that was in front: a history entry by id,
   * or text (which the watcher then records). Without Accessibility on
   * macOS the core shows a toast instead and asks for the permission once.
   */
  paste?: { entry: number } | { text: string };
  /**
   * Hide, then bring this window (an id from `windows.list`) to the front,
   * restoring it if minimised. Needs Accessibility on macOS like `paste`,
   * with the same toast when missing.
   */
  focus?: string;
  /**
   * Hide, then move and resize a window: `name` is a layout from
   * `WindowLayout`, `id` a window from `windows.list` (the focused window
   * when absent, which is why the panel hides first). The HUD then shows the
   * layout's name, or why it did not happen. Needs Accessibility on macOS
   * like `focus`, with the same toast when missing.
   */
  layout?: WindowLayoutRequest;
  /**
   * Hide, then bring a space (an id from `windows.spaces`) in front. On
   * macOS the strip moves by a synthesised swipe too fast to animate
   * (needs Accessibility) and the window used there last is raised; the
   * HUD says so when it could not.
   */
  space?: string;
  hide?: true;
  toast?: { title: string; message?: string; style?: "success" | "failure" };
  /**
   * A line in the HUD (the small capsule at the bottom of the screen) once
   * the panel has hidden, for a pick with no other visible result; `copy`
   * shows "Copied" there by itself, this replaces that text.
   */
  hud?: string;
  /**
   * Large Type: the panel hides and the text is shown across the screen
   * in a type size fitted to the width (a code's digits grouped, a
   * code-like text in monospace), until any key, a click, or 8 s. For an
   * OTP, an IP, a licence key read from across the room. Cut at 400
   * characters; blank text shows nothing.
   */
  large_type?: string;
  /**
   * Dialog jump: hide, then type this path into the open or save panel
   * the app in front has up (its Go to Folder sheet: cmd+shift+g, the
   * path pasted, Return; ctrl+l on a GTK chooser). The HUD says which
   * panel took it, or that none was up. `dialog.current()` (api.ts) says
   * whether one is, so a row can lead with the action only then. Needs
   * Accessibility on macOS like `paste`, with the same toast when missing.
   */
  dialog?: string;
  /** Stay open and list again. */
  keep?: true;
  /**
   * Drill in: the UI pushes a level scoped to that palette (any extension's).
   * `args` reach its `list`/`pick`/`detail` as `ctx.args`, so a palette can
   * list the children of the picked item; a level with args is always listed
   * from the extension, never from the index.
   */
  push?: { extension: string; palette: string; args?: unknown; /** Typed into the level's search box on arrival (a fallback row carrying the root query in). */ query?: string; /** The level's crumb, in place of the palette's title: the folder being browsed, the file the apps are for. */ title?: string; /** The level's search box, in place of the palette's placeholder: "Search apps" for the apps a file opens with. */ placeholder?: string };
  /**
   * Show output: the UI pushes a detail-only level (the Detail, full width;
   * `title` is the level's crumb). With `actions` it is a preview of a row:
   * they are listed and their keys work there (bare keys too), Enter is the
   * first, and one run picks the level the show came from with that action
   * id, the show closing as its answer lands (a view's next tree, a toast).
   * Without, Enter goes back.
   */
  show?: Detail & { title?: string; actions?: Action[] };
  /** A render tree (`View`): from a list, pushes a view level; from a view, replaces its tree. */
  view?: View;
  /** A prompt (`Form`): pushes a form level; from a form, shows it again (with `errors`). */
  form?: Form;
};

/**
 * How the palette was opened, given to `list`/`pick`/`detail`: the chosen
 * `filter` id (absent means the first), and the `args` of an `Effect.push`
 * that opened this level (absent at the root and on a plain drill-in).
 * `refresh` on a `list`: the user asked for a fresh listing (the shell's
 * Refresh action), so a cache the palette keeps should step aside.
 * `values` on a `pick`: the submitted fields of an `Effect.form`.
 */
export type Ctx = {
  filter?: string;
  args?: unknown;
  refresh?: boolean;
  values?: FormValues;
  /** On a `list`: the root's inline section asks (`Palette.inline`), so a palette that lists hints for an empty query can answer only what matched. */
  inline?: true;
  /**
   * On a `pick`: the ids it runs on, always, the pick's `id` first. Every
   * marked id for an `Action.multi` action run over marked rows, else just
   * `[id]`, so one loop serves both: `for (const id of ctx.ids)`. A test
   * calling `pick` directly may leave ctx out, hence `ctx?.ids ?? [id]`.
   */
  ids?: string[];
  /** The level is in the bar popover (420 px wide, `docs/extensions.md`, bar items): a `view` lays out for it, a `list` may cut its rows. Absent in the panel. */
  compact?: true;
  /**
   * On a `list` inside the palette's own level: show `items` now, while
   * `list` is still working (an input palette whose rows come from a slow
   * source, or from several: the cached or fast ones first). Each call
   * replaces the rows shown; what `list` returns replaces them all. Only
   * the latest query's rows are ever drawn, and the loading sweep keeps
   * running until `list` returns. Absent where nothing streams (the root's
   * sections, a cached listing), so call it as `ctx?.partial?.(items)`.
   */
  partial?: (items: Item[]) => void;
};

/**
 * What a palette's rows are at the root next to everyone else's. `primary`:
 * reached by name (apps, windows, bookmarks, quicklinks); `normal`: browsed
 * (containers, pull requests, devices), the default; `catalog`: a big
 * static list where any query matches dozens of rows (emoji, icons,
 * unicode, colours). The core ranks a tier's rows up or down and caps how
 * many one palette shows at the root (`docs/extensions.md`, "tier"); the
 * config file can override it per palette.
 */
export type Tier = "primary" | "normal" | "catalog";

type PaletteBase = {
  /** Section label at the root; the manifest's `title` wins over it, the palette key stands in when neither has one. */
  title?: string;
  /** The palette's own row at the root: a glyph, emoji or hex colour, or a brand tile (`tile()`). */
  icon?: OwnIcon;
  /**
   * The rows change between shows (states, OTP codes, tabs): listed again
   * every time the panel is shown so they are current at the root (with
   * `input` the rows are never at the root anyway). Picks still rank them
   * unless the manifest says `"remember": false`.
   */
  live?: boolean;
  columns?: number;
  /**
   * Items are never indexed: `list(query)` runs on every keystroke inside
   * the palette and its rows show as returned. The root only has the
   * palette's own row.
   */
  input?: boolean;
  placeholder?: string;
  /** Open with the detail pane showing. */
  showDetail?: boolean;
  /**
   * A scope dropdown; the chosen id reaches `list` as `ctx.filter`. First is
   * the default. An indexed palette is listed again per filter (the core
   * caches each until the palette re-lists); an input palette gets it with
   * every keystroke.
   */
  filters?: { id: string; title: string }[];
  /**
   * Seconds a listing stays good for. The core persists every listing and
   * restores it at the next start; with a `ttl` it lists the palette again
   * only when the restored listing is older than that (in a low-priority
   * pass after startup), without one on every start as before. `live` still
   * re-lists on every show. The manifest's `ttl` is the one that counts
   * (`checkPalettes`); this one is a fallback while the manifest has none.
   */
  ttl?: number;
  /**
   * When the palette's first listing of a run runs. `true`: at the first
   * panel show rather than at process start, for a listing that reaches
   * the network. `"visit"`: the first time the user is inside the
   * palette (or the sidebar shows it), for a listing that prompts
   * (1Password authorises `op` per app): pal asks for nothing before the
   * feature is used. Either way the cached rows restore into the root at
   * startup, and from that listing on `ttl` and `live` apply as usual.
   * The manifest's `lazy` wins over this one (`checkPalettes`).
   */
  lazy?: boolean | "visit";
  /** The palette's tier at the root; the manifest may declare it instead. */
  tier?: Tier;
  /**
   * The actions of every row that declares none of its own: sent once with
   * the palette's meta rather than on every item, which is what a catalog
   * of thousands of rows with the same four actions wants (eleven thousand
   * copies of `Copy glyph` were half of the icons listing on the wire). A
   * row's own `actions` replace them whole; `[]` on a row still means inert.
   */
  actions?: Action[];
  /**
   * Inline results at the root: with `inline: true`, a root query that
   * `match` accepts (a regex, a regex source, or a predicate; the manifest
   * may declare the string form for the store) runs `list(query, { inline:
   * true })` and its first rows show at the root under the palette's title,
   * above the index's hits, with their own actions. Debounced like the
   * palette's own keystrokes and dropped when the query moves on; a list
   * that takes over `INLINE_TIMEOUT_MS` (host) is left out.
   */
  match?: RegExp | string | ((query: string) => boolean);
  inline?: boolean;
  /**
   * Fallback rows when the root query matched nothing (or under the hits
   * with `general.fallbacks_always`): `true` adds an "Ask <title>" row that
   * opens the palette with the query typed; a string is that row's title
   * with `{query}` filled in ("Search Files for “{query}”"); a function
   * answers the rows itself (quicklinks: every `{query}` link filled in),
   * picked through `pick` as any row. `general.fallbacks` orders them.
   */
  fallback?: true | string | ((query: string) => Item[] | Promise<Item[]>);
  /**
   * Rows that join the root's fallback section after it painted, under the
   * "Search the web" row: for what needs the network (Google Search's
   * suggestions), which `fallback` would make the whole section wait on.
   * Asked only while that section shows (nothing else matched, or
   * `general.fallbacks_always`), so a query the index answered never
   * leaves the machine; a reply for a query that moved on is dropped.
   */
  lateFallback?: (query: string) => Item[] | Promise<Item[]>;
  /**
   * What is worth showing before anything is typed: a few rows for the
   * root's "Now" section (the next event, the running timer, what is
   * playing, what is on the clipboard). Asked on every show of the empty
   * root, so keep it fast and cached; `general.now` orders the palettes.
   * A row's `section` names its own section ("Clipboard"), else "Now".
   */
  suggest?: () => Item[] | Promise<Item[]>;
  /**
   * Rows are marked with Tab, and with a bare `x` while nothing is typed,
   * too (cmd+click and shift+↑↓ mark in every palette): for a palette
   * whose rows are gathered (files to trash, windows to close). Not next
   * to `filters`: Tab cycles those.
   */
  multi?: boolean;
  /**
   * A view palette only: seconds between re-asks of `view(ctx)` while
   * its level is open (on top of the panel or the popover), each answer
   * replacing the tree in place with the keyed transitions; `on` adds
   * triggers (`media`: a track or player change, `wake`, `network`,
   * `show`: the panel shown with the level kept). The pull half of live
   * views; `view.update` is the push half (docs/extensions.md, "Live
   * views"). The manifest's win over these (`checkPalettes`).
   */
  refresh?: number;
  /** A view: the triggers that re-ask it while open (above). A list palette: the triggers that list it again while it is showing (`clipboard` on the clipboard history). */
  on?: ViewTrigger[];
  /** `id` is the picked row, or the first marked one with `ctx.ids` carrying them all (`Action.multi`). */
  pick(id: string, action?: string, ctx?: Ctx): Effect | void | Promise<Effect | void>;
  /**
   * A view palette with a `surface` node: what its page sends
   * (`pal.send(msg)`), with the level's `ctx.args`. A value returned (not
   * undefined) is the page's reply, what `pal.send` resolves with; a throw
   * rejects it with the message.
   */
  onMessage?(msg: unknown, ctx?: Ctx): unknown | Promise<unknown>;
  /**
   * The detail pane's content for one item, asked when the pane is open and
   * the cursor rests on an item whose inline `detail` has no markdown (its
   * metadata may be inline; what comes back is merged over it). The host
   * caches the answer per item until the palette lists again. Declaring it
   * makes the palette `detail: "lazy"` in its meta.
   */
  detail?(id: string, ctx?: Ctx): Detail | void | Promise<Detail | void>;
};

/** Rows: `list` answers them; `view` names the layout inside. */
export type ListPalette = PaletteBase & {
  /** Inside the palette; the root is always a list. */
  view?: "list" | "grid";
  list(query?: string, ctx?: Ctx): Item[] | Promise<Item[]>;
};

/**
 * A view palette: no rows to index, the root has only its own row, and
 * opening it (Enter on that row, its hotkey, an `Effect.push` to it) asks
 * `view(ctx)` for the tree. Picks arrive at `pick` with the view's `id`
 * and the action's id; `ctx.args` are the push's.
 */
export type ViewPalette = PaletteBase & {
  view(ctx?: Ctx): View | Promise<View>;
  list?: never;
};

/**
 * What an extension declares under a key of `Extension.palettes`: rows
 * (`ListPalette`, has `list`) or a drawing (`ViewPalette`, has `view`).
 * Both share `PaletteBase`: `title`, `icon`, `pick`, `detail`, the flags.
 */
export type Palette = ListPalette | ViewPalette;

// ---- bar: glanceable state on the menu bar / sketchybar --------------------
// An extension puts an item on the bar (`docs/design/bar.md`): one `render`
// answers the item's whole state, the core diffs it and draws it on every
// target, and a click opens pal's own popover (a menu level, a palette, a
// view) or asks the extension for an Effect. `view.ts` (`checkBarItem`)
// checks an item before it goes out, as `checkView` does a tree.

/** What an item may be coloured: the tag palette plus the bar's own text roles. */
export type BarColor = TagColor | "text" | "muted" | "accent" | "destructive";

/**
 * One coloured run of a strip (`BarItem.segments`): a small glyph and/or
 * text with its own colour. `icon` may be a picture (`{ image }`, as an
 * item's: a product's real logo, `template` to take the bar's ink); then
 * the menu bar draws each of the item's segments as a status item of its
 * own (one image cannot hold several pictures), as sketchybar always does.
 * A click on a segment runs the item's `segment:<id>` action: an answer
 * that is a `view`, `push` or `show` opens the popover on that level (a
 * popover on that segment's tab), anything else opens the item's popover
 * as a click on the item would.
 */
export type BarSegment = { id: string; icon?: string | { image: string; template?: boolean }; text?: string; color?: BarColor; tooltip?: string };

/**
 * What `render` answers: the item's whole state. The core diffs it against
 * the last one and touches only what changed on each target.
 */
export type BarItem = {
  /** The rule: true takes no space, on every target. `render` keeps running. */
  hidden?: boolean;
  /**
   * With `hidden`: the shape the user may keep on the strip anyway
   * (`[bar.items."ext/id"] show = "always"`), drawn muted by the core, no
   * badge or segments; its `menu` is the popover, so the item stays a way
   * in. Absent, a hidden item hides under either setting (signed out:
   * nothing to open a popover on). The extension never reads the setting.
   */
  empty?: BarEmpty;
  /** A glyph (drawn from the bundled Nerd Font), an emoji, `{ image }` (`icon://`, `data:image/`, an absolute path to an image file), `{ app }`. `Icon`'s image form gains `template?: boolean`. */
  icon?: Icon;
  /** Text beside the icon: a count, a code, a track. Short; the menu bar has no truncation of its own. */
  title?: string;
  /** Extra runs after the title, each its own colour: prs' four state counts. Menu bar: joined into the title text. */
  segments?: BarSegment[];
  /** A count, or a dot: drawn as a small red mark on the icon (menu bar), a coloured count after the label (sketchybar). */
  badge?: number | "dot";
  /** Tints the icon and the title. Menu bar: the icon is a template image (system tint) unless a colour is set. */
  color?: BarColor;
  /** Draws the item as an alarm (destructive colour, non-template icon) and the popover's title bar red. */
  urgent?: boolean;
  /** The number could not be refreshed: muted, tooltip says so. Set by the core on a failed render too. */
  stale?: boolean;
  /** 0..1, drawn as a thin fill under the icon (menu bar image) or a rule of box-drawing characters (sketchybar). */
  progress?: number;
  tooltip?: string;
  /** Seconds until the next `render`, this once (prs: 60 while checks run, else the manifest's `every`). */
  refresh?: number;
  /**
   * Per-render bar background tint (a named bar colour, `#rrggbb`, or
   * `subtle`: the bar's own text colour, faint, a capsule that groups the
   * item on any bar); sketchybar only: a 22 pt band with rounded ends, its
   * ink black or white by contrast on a solid colour unless `color` names
   * one. With `segments` the band runs behind them all, a capsule with
   * round ends (a sketchybar bracket of the item's names).
   */
  background?: string;
  /** Per-render glyph size in points; wins over the Bar settings size. */
  icon_size?: number;
  /** Per-render title/segment size in points; wins over the Bar settings size. */
  label_size?: number;
  /** Fixed glyph slot width in points, keeping changing glyphs from moving neighbours; sketchybar only. */
  icon_width?: number;
  /** Per-render sketchybar placement; wins over the item's configured position. */
  position?: string;
  /** Actions for an upward/downward sketchybar scroll; each reaches `onAction`. */
  scroll?: { up: string; down: string };
  /** Run `onOpen` on a click or item hotkey even when this item also has a menu. Hover still opens the menu. */
  click?: "open";
  /** What a click, the item's hotkey or a hover peek opens. Absent: the click is `bar/open` and the extension answers an Effect; hover does nothing. */
  menu?: BarMenu;
  /**
   * What only the item's glance card draws (`general.glance`), never a
   * strip: `lines` under its text, at most 3, each a way in of its own:
   * a click runs the line's `action` (`onAction`), its Effect opened the
   * way a click on an item without a menu opens one. Media's `playing`:
   * "also: Weird Fishes · Spotify".
   */
  glance?: { lines?: { text: string; action?: string }[] };
  /** The facts the item knows, published as `<extension>/<name>` with this render (`docs/design/states.md`): what its manifest `rules` and anyone's expressions read. A JSON scalar each; `null` withdraws one. Not drawn. */
  states?: Record<string, StateValue>;
};

/** `BarItem.empty`: the glyph, a title (weather's reading), the honest tooltip ("No unread mail") and the popover of an item with nothing to say. */
export type BarEmpty = { icon?: Icon; title?: string; tooltip?: string; menu?: BarMenu };

/**
 * Always pal's popover, on every target. `nodes`: a menu level (rows with
 * shortcuts, ticks, sections, submenus). `{ palette }`: that palette level
 * (any extension's), `args` as for `Effect.push`. `{ view }`: the tree as a
 * view level.
 */
export type BarMenu = BarMenuNode[] | { palette: string; extension?: string; args?: unknown } | { view: View };

export type BarMenuNode =
  /** A row; `action` (default `id`) reaches `onAction`. `checked` draws a tick, `disabled` greys it. */
  | { type: "item"; id: string; title: string; subtitle?: string; icon?: Icon; shortcut?: string; checked?: boolean; disabled?: boolean; style?: "destructive"; action?: string }
  /** A captioned group; separators around it are the renderer's. */
  | { type: "section"; title?: string; children: BarMenuNode[] }
  | { type: "submenu"; title: string; icon?: Icon; children: BarMenuNode[] }
  | { type: "separator" };

/** When the core asks `render` again. `every` is seconds (min 10, like Raycast's interval); `on` adds triggers. */
/** `state:<name>` renders when that state's value changes (`state:*`: any state, and any hold or reset by hand); docs/design/states.md. */
export type BarRefresh = { every?: number; on?: ("show" | "wake" | "network" | "focus" | "minute" | `state:${string}`)[] };

/** One named, static state Settings can put through an item's preview strip. It never reaches the live bar. */
export type ManifestBarMock = { title: string; item: BarItem };

/** `pal.json`: `states.<name>`: one state the extension publishes, readable without the code. */
export type ManifestState = { description?: string; kind?: "boolean" | "number" | "string" };

/** A state's value: a JSON scalar; `null` is unknown. */
export type StateValue = boolean | number | string | null;

/** Which layer answers for a state: set by hand, its expression, a publisher (an extension's key, or `builtin`), or the declared default. */
export type StateSource = "manual" | "expr" | "default" | { published: string };

/** One state as `state.list()` answers it (`pal_core::states::Entry`). */
export type StateEntry = { name: string; value: StateValue; source: StateSource; /** Unix ms the manual value lasts until. */ until?: number; expr?: string; description?: string; /** The expression failed; the value is null. */ error?: string; /** Declared in the config, else it exists because something set it. */ declared: boolean; builtin: boolean };

/** The core's `states/changed`: the states whose resolved value changed, with the new values. */
export type StatesChanged = { states: Record<string, StateValue> };

// ---- controls (docs/design/controls.md) -------------------------------------
// A control is a small contract pal defines: an extension that provides one
// declares it in `pal.json` (`controls`), handles its ops in the default
// export (`Extension.controls`) and publishes its state; any extension asks
// for "my volume" and pal answers whoever serves it: the caller's group's
// binding (`[groups.<id>]`), else the caller itself.

/** The controls pal defines. */
export type ControlName = "volume" | "power" | "inputs" | "outputs" | "player";
export const CONTROL_NAMES: readonly ControlName[] = ["volume", "power", "inputs", "outputs", "player"];

/** What every control's state carries: the provider's device name ("75\" Neo QLED"), for a slot's tooltip and the group editor. */
type ControlBase = { device?: string };
/** `volume`: `level` 0..1 when the device reports one (absent: it only steps), `muted`. */
export type VolumeState = ControlBase & { level?: number; muted?: boolean };
/** `power`: `on`, and `busy` while it wakes or goes to sleep. */
export type PowerState = ControlBase & { on?: boolean; busy?: boolean };
/** One input a device switches to. */
export type ControlInput = { id: string; name: string; icon?: Icon };
/** `inputs`: what the device switches between and which is on. */
export type InputsState = ControlBase & { list?: ControlInput[]; current?: string };
/** One place the sound can play: a TV's speakers, a soundbar, Q-Symphony. */
export type ControlOutput = { id: string; name: string; icon?: Icon };
/** `outputs`: where the device's sound plays, which one now, and `reconnect` when the provider can move it away and back (what wakes a soundbar gone quiet). */
export type OutputsState = ControlBase & { list?: ControlOutput[]; current?: string; reconnect?: boolean };
/** `player`: what plays. `position` is seconds as of `at` (unix ms); `palette` the provider's own Now Playing palette; `item` the provider's own bar item for this playback (media's item skips the player while that one is on a strip); `same` what else shows the same playback: the bundle ids of the system's players (media drops those rows), or `ext:<key>` for another extension's player (media drops that one on the same title, and its own item may step aside). */
export type PlayerState = ControlBase & {
  state?: "playing" | "paused" | "stopped";
  title?: string;
  artist?: string;
  album?: string;
  /** A url or a `data:` image. */
  artwork?: string;
  /** The app it plays in ("YouTube"). */
  app?: string;
  position?: number;
  at?: number;
  duration?: number;
  palette?: string;
  /** The provider's own bar item for this playback (`"playing"`): media's item steps aside while that one shows. */
  item?: string;
  /** The provider has its own row in the root's Now section for this playback (Spotify's): `media`'s Now row leaves it out. */
  now?: boolean;
  /** The same playback shown elsewhere: a system player's bundle id (`com.spotify.client`), or `ext:<key>`, another extension's player (Now playing's Spotify session names `ext:spotify`). */
  same?: string[];
};
export type ControlStates = { volume: VolumeState; power: PowerState; inputs: InputsState; outputs: OutputsState; player: PlayerState };

/** Who serves a control for the caller: an instance key, and the device name it published. */
export type ControlProvider = { key: string; device?: string };
/** A control as `controls.get` answers it: the provider's state with who it is. `power` in a group answers every member's, `on` when any is. */
export type Served<C extends ControlName = ControlName> = ControlStates[C] & { provider: ControlProvider } & (C extends "power" ? { members?: (PowerState & { key: string })[] } : unknown) & (C extends "player" ? { /** Whether the provider's `item` is on a strip now (the core's answer; absent without an `item`). */ item_shown?: boolean } : unknown);

/** The ops each control takes, by name, with their arguments. */
export type ControlOps = {
  volume: { set: [level: number]; step: [dir: 1 | -1]; mute: [on: boolean] };
  power: { set: [on: boolean] };
  inputs: { set: [id: string] };
  outputs: { set: [id: string]; reconnect: [] };
  player: { play_pause: []; next: []; previous: []; seek: [seconds: number] };
};
export type ControlOp<C extends ControlName> = keyof ControlOps[C] & string;

/** `Extension.controls`: a handler per op of each control the extension provides; what it answers is ignored, a throw is the caller's error. Runs in the provider's own context (its settings, storage). */
export type ControlHandlers = { [C in ControlName]?: { [O in keyof ControlOps[C]]?: (...args: ControlOps[C][O] & unknown[]) => unknown } };

/** `controls/changed` (core to host): per published or regrouped control, who published it and the instance keys whose `get` answer moved. */
export type ControlsChanged = { changes: { control: ControlName; provider: string; keys: string[] }[] };
/** `controls/run` (core to host): one op on the provider's handler. */
export type ControlRun = { extension: string; control: ControlName; op: string; args?: unknown[] };

/** `[groups.<id>]`: devices used together. `members` are instance keys; `volume`, `inputs` and `outputs` the member serving each (unset: each member its own); power is every member's. */
export type Group = { title?: string; members?: string[]; volume?: string; inputs?: string; outputs?: string };

/** `pal.json`: `bar.<id>`, readable without code (the Settings window lists it, hidden or not). */
/**
 * One presentation rule of a bar item (`docs/design/states.md`, "Rules"):
 * while `when` (a state expression, typically over the states the item's
 * render publishes: `power.level < 20`) holds, the core hides the item,
 * marks it urgent, or draws it with these appearance keys (the
 * `[bar.items]` look keys: `color`, `size`, `position`, `dim`, `icon`,
 * `show_title`...). Rules apply in order, later wins. The user overrides
 * one by its `id` in the config, any key alone, or adds their own. An
 * extension states its facts and declares its defaults here rather than
 * deciding presentation in `render`; the settings that used to pick a
 * threshold or a colour are gone with that.
 */
export type ManifestBarRule = { id: string; when: string; description?: string; hidden?: boolean; urgent?: boolean; color?: string; urgent_color?: string; size?: number; icon_size?: number; text_size?: number; dim?: number; opacity?: number; spacing?: number; show_icon?: boolean; icon?: string; show_title?: boolean; badge_color?: string; badge_style?: "count" | "dot" | "none"; width?: number; font?: "system" | "mono"; max_chars?: number; position?: string };

export type ManifestBar = { title: string; description?: string; refresh?: BarRefresh; /** `false`: a glance-only item, its card (`general.glance`) its place: no strip draws it unless the user gives it a `target`, and it renders while a card shows it. Media's `playing`. */ strip?: boolean; /** Named Settings-only preview states; `title` describes the condition, `item` is an ordinary render state. */ mocks?: Record<string, ManifestBarMock>; /** The popover's key table, as a palette's: what each key does in the item's own `{ view }` level. */ keys?: ManifestKey[]; /** The item's presentation rules, in order (`ManifestBarRule`). */ rules?: ManifestBarRule[]; /** The item's own settings: Settings › Bar shows them on its pane, the file keeps them in `[bar.items."<key>".settings]`, and every render and action gets them resolved as `ctx.settings`. What the extension's palettes read too stays an extension setting. */ settings?: SettingSpec[] };

/**
 * Why `render` runs, and what a popover-opening click carried. `compact`:
 * what the call answers is drawn in the bar popover (420 px wide, as tall
 * as its content up to 480), so a `{ view }` menu or a `view` effect lays
 * out for that width; the core sets it on every bar call today, since
 * the popover is the only surface a bar item draws on.
 */
export type BarCtx = { reason: "load" | "every" | "show" | "wake" | "network" | "focus" | "minute" | "state" | "settings" | "update" | "cli" | "open"; anchor?: "menubar" | "sketchybar" | "hotkey" | "cli"; compact?: true; /** On `onAction` from the popover: what a `View.input` field held on Enter (`input`), a form's fields, a slider's clicked fraction (`value`). */ values?: Record<string, string>; /** On `onAction`: the rows it runs on. A `multi` action with rows marked (`NodeBase.mark`): every marked id, the cursor's first when it is marked. Any other action: absent. */ ids?: string[]; /** Which instance of a `multi` extension the item belongs to, so it can name its account in `title`; absent for a non-`multi` extension. */ instance?: InstanceInfo; /** The item's own settings (`ManifestBar.settings`) as they apply: the declared defaults under `[bar.items."<key>".settings]`. The host always fills it, falling back to the declared defaults key by key; a test calling `render` directly may leave it out. */ settings?: Record<string, unknown> };

/**
 * Which instance of a `multi` extension the code runs as (`instance()` in
 * api.ts, `BarCtx.instance`): the `key` is what every table, file and link
 * is spelled with (`gmail@work`), `name` the manifest's, `title` what the
 * user called it ("Work"; the default instance has none until named).
 */
export type InstanceInfo = { key: string; name: string; title?: string; isDefault: boolean };

export type BarSource = {
  render(ctx: BarCtx): BarItem | Promise<BarItem>;
  /** A menu node was picked, its `action`. Any Effect; `keep` re-renders the item. A segment click opens the popover, like the rest of the item — it never reaches `onAction`. */
  onAction?(action: string, ctx: BarCtx): Effect | void | Promise<Effect | void>;
  /** A click on an item without `menu`, or one whose rendered item says `click: "open"`. */
  onOpen?(ctx: BarCtx): Effect | void | Promise<Effect | void>;
  /** The popover opened on the item (a peek counts; `bar/shown`): warm the cache the palette or view will read. */
  onShown?(ctx: BarCtx): void | Promise<void>;
};

/** What `hello` and `extension/loaded` (host to core) say about a bar item: the manifest's entry with its id, and whether the code has a `BarSource` for it (false: an error row in Settings, never rendered). */
export type BarMeta = ManifestBar & { id: string; source: boolean };

/**
 * The default export of an extension's `index.ts`: its palettes by key,
 * and its bar items by id (`bar.<id>` in the manifest). The key is the
 * palette's id in the config file (`[palettes.<id>]`), the manifest
 * (`Manifest.palettes`) and an `Effect.push`. Write it as
 * `export default defineExtension({ palettes: { ... } })`, or with
 * `satisfies Extension`. `dispose` runs before the extension is reloaded
 * or removed: clear the intervals and watchers a bar item runs, since the
 * old module instance stays resident and what it left running would keep
 * pushing.
 */
export type Extension = { palettes: Record<string, Palette>; bar?: Record<string, BarSource>; link?: LinkHandler; /** The ops of the controls it provides (`Manifest.controls`, docs/design/controls.md). */ controls?: ControlHandlers; dispose?(): void | Promise<void> };

// ---- links (pal://<extension>/<route>) -------------------------------------
// An extension's own deep links (docs/design/links.md): `pal.json` declares
// them under `links` so the store and the settings window can list them
// without the code, `Extension.link(route, params)` answers them. The host
// checks the route is declared, the required params are there and coerces
// the rest by `type` (`checkLinkParams`, manifest.ts) before calling.

/** What one parameter of a route is: its type (`string` unless said), whether it must be given, a line for the store. */
export type ManifestLinkParam = { description?: string; required?: boolean; type?: "string" | "number" | "boolean" | "json" | "string[]" };

/** `pal.json`: `links.<route>`. `confirm: true` makes the link ask before running whatever `general.deeplink_confirm` allows. */
export type ManifestLink = { description?: string; confirm?: boolean; params?: Record<string, ManifestLinkParam> };

/** The params as `link` receives them: coerced by the manifest's `type`, a missing optional one absent. */
export type LinkParams = Record<string, string | number | boolean | string[] | unknown>;

/**
 * Answers `pal://<extension>/<route>?params`: an `Effect` like a pick's
 * (`copy`, `paste`, `open`, `focus`, `layout`, `hud`, `toast`, `push`,
 * `hide`), or nothing. `keep`, `show`, `view` and `form` need the level a
 * pick came from and are refused by the host, as `effects.run` refuses
 * them.
 */
export type LinkHandler = (route: string, params: LinkParams) => Effect | void | Promise<Effect | void>;

// ---- manifest (pal.json) -------------------------------------------------
// Read by the host without running the extension's code, so the settings
// window can show an extension whose code fails to load. Mirrored by hand in
// app/src/ui/SettingsTypes.ts.

/** One choice of a `select` setting: `id` is the stored value, `title` what the window shows. */
export type SettingOption = { id: string; title: string };

/** `scope: "instance"`: the setting identifies the account (a server url, a workspace) and is never inherited by another instance of a `multi` extension; a `secret` never is either. `required`: the extension does nothing without it, so an empty one is listed under "needs setup"; `only`: read only while other settings hold these values (`{ "auth": "token" }`, `{ "invidious_url": "" }`), and a `required` one is missing only then. `local`: the value belongs to this machine (a list of folders) and never syncs with a pal account; `hotkey` and `path` settings are local without it (docs/config.md "Sync"). */
type SettingBase = { id: string; label: string; description?: string; scope?: "instance"; required?: boolean; only?: Record<string, string>; local?: boolean };

/** One setting an extension declares, with its default. */
export type SettingSpec = SettingBase &
  (
    | { kind: "text"; placeholder?: string; default?: string }
    /** The file holds a `keychain:` or `env:` reference; the value never sits in it as plain text. */
    | { kind: "secret"; placeholder?: string; default?: string }
    /** `slider` with both `min` and `max` draws a slider in place of the box (an app before it shows the box). */
    | { kind: "number"; min?: number; max?: number; step?: number; unit?: string; slider?: boolean; default?: number }
    | { kind: "boolean"; text?: string; default?: boolean }
    | { kind: "select"; options: SettingOption[]; default?: string }
    | { kind: "hotkey"; default?: string }
    | { kind: "path"; pick?: "file" | "folder"; placeholder?: string; default?: string }
    | { kind: "list"; placeholder?: string; default?: string[] }
  );

/**
 * What a palette is, in one word, as the manifest states it and the code
 * implies it (`kindOf` in manifest.ts): `view` answers `view(ctx)`, `grid`
 * is `view: "grid"`, `input` is `input: true`, `live` is `live: true`
 * without `input`, else `list`. The two must agree (`checkPalettes`).
 */
export type PaletteKind = "list" | "live" | "input" | "grid" | "view";

/** One line of a palette's key table in the manifest: what a key does, for the store and the settings window. */
export type ManifestKey = { keys: string; title: string };

/**
 * What the manifest says about one palette: its static, author-facing
 * description (docs/extensions.md, "Where a palette is described"). The
 * code defines the behaviour; where both say a thing (`title`, `ttl`) the
 * manifest wins and the host warns if they differ.
 */
export type ManifestPalette = {
  /** The section label at the root and the settings window's row; over the code's. */
  title?: string;
  description?: string;
  /** Must agree with what the code implies; a mismatch is a load warning. */
  kind?: PaletteKind;
  /** The key table the store and the settings window show. */
  keys?: ManifestKey[];
  /** Where the palette sorts among the bundled ones (lower first). */
  rank?: number;
  settings?: SettingSpec[];
  /** See `Palette.ttl`; this value wins over the code's. */
  ttl?: number;
  /** See `Palette.lazy`: the first listing waits for the first panel show (`true`) or the first visit to the palette (`"visit"`); this value wins over the code's. */
  lazy?: boolean | "visit";
  /** See `Palette.refresh` (a view palette): seconds between re-asks while open; this value wins over the code's. */
  refresh?: number;
  /** See `Palette.on`: the triggers that re-ask an open view; this value wins over the code's. */
  on?: ViewTrigger[];
  /** See `Palette.tier`; this value wins over the code's. */
  tier?: Tier;
  /** See `Palette.match`: the regex source, for the store; the code's wins when both are set. */
  match?: string;
  /** See `Palette.inline`. */
  inline?: boolean;
  /** See `Palette.fallback`: `true` for an "Ask" row, a string for its title. */
  fallback?: boolean | string;
  /** Extra words the palette's row at the root answers to (`gh`, `hass`), on top of its title, key and the extension's `keywords`; they name its rows too (`gh pal`). */
  keywords?: string[];
  /** The switcher chord to suggest (`alt+tab`): applied when `palettes.<id>.hold` is unset in the config; `""` there turns it off. */
  hold?: string;
  /** The rows are windows, most recent first: the switcher's quick tap (a release before the show) switches to the window before without painting, and the Window switcher feature is this palette's chord. Windows sets it. */
  tap?: boolean;
  /** Serves file dialogs: while an open or save panel is in front, the empty root's hint opens this palette (its rows carry Use in dialog). Files sets it. */
  dialog?: boolean;
  /** An input palette that works on a text (translate it, change its case): the Android app lists its rows for a text selected or shared on the phone, where a row's `paste` replaces the selection. */
  text?: boolean;
  /** `false`: picks are not remembered and never reorder the rows, for a palette whose order is the point (OTP codes, an inbox, windows most recent first) or whose ids last one listing. Input and view palettes are never remembered. */
  remember?: boolean;
  /** Bundle ids (`com.google.Chrome`): while one of these apps is in front, the palette's rows that have the typed word lead the root, an exact name elsewhere included. Browser Tabs names the browsers. macOS only; `[palettes.<id>] front = false` turns it off. */
  front?: string[];
};

/**
 * `pal.json`, next to `index.ts`. `name` and `version` are required by
 * `pal install`; the rest is what the settings window shows and the
 * settings the extension declares.
 */
export type Manifest = {
  /** The directory name and the config key: lowercase letters, digits, `-`, `_`, `.`. */
  name: string;
  title: string;
  description?: string;
  version?: string;
  /** A glyph, emoji or hex colour, or a brand tile; the settings window's row for the extension. */
  icon?: OwnIcon;
  author?: string;
  /** `bundled` for the ones that ship with pal, else a repo like `github.com/zcag/pal-github`. */
  repo?: string;
  /** Words every palette's row at the root answers to, on top of its title and key: the short names people type for the product (`gh`, `ha`, `1p`). */
  keywords?: string[];
  /** Extension-level settings, `[extensions.<name>]` in the file. */
  settings?: SettingSpec[];
  /** Per-palette settings, `[palettes.<id>].settings` in the file, keyed by the palette's key in `Extension.palettes`. */
  palettes?: Record<string, ManifestPalette>;
  /** The bar items, keyed by their id in `Extension.bar`: title and refresh schedule, readable without the code. */
  bar?: Record<string, ManifestBar>;
  /** The routes `Extension.link` answers (`pal://<name>/<route>`), with their params, readable without the code. */
  links?: Record<string, ManifestLink>;
  /** The states the code publishes with `state.set` (`docs/design/states.md`), keyed by the bare name: what the States palette shows for one before it is ever set. */
  states?: Record<string, ManifestState>;
  /**
   * The extension can run as several configured instances (two accounts,
   * two homes; docs/design/instances.md): each `[instances."<name>@<suffix>"]`
   * in the config file is one, with its own settings, storage, palettes
   * and bar items, run in its own worker. A palette title may carry
   * `{instance}` for where the instance's title goes.
   */
  multi?: boolean;
  /**
   * The `PROTOCOL` the package was built against, stamped by `pal-pack`;
   * never written by hand. A host whose `[PROTOCOL_MIN, PROTOCOL]` does not
   * hold it skips this copy. Absent (a source checkout, a hand-made
   * extension): runs everywhere.
   */
  protocol?: number;
  /** Extensions this one does not load without (their names); installing it installs them, and it loads once they are there and turned on. */
  requires?: string[];
  /** Extensions some of its actions use (their names): the actions that need one hide while it is missing. */
  suggests?: string[];
  /** The controls it provides (`Extension.controls`, docs/design/controls.md): what Settings › Groups offers it for, readable without the code. */
  controls?: ControlName[];
  /**
   * Its storage syncs with the user's account (docs/design/accounts.md):
   * present is opted in, each key merged by its rule; a key not listed
   * syncs as `latest`, one marked `local` never leaves the machine.
   */
  sync?: Record<string, SyncRule>;
  /** Its leaderboards: what `leaderboard.post` and the kit's `pal.score` may post to. */
  leaderboards?: LeaderboardSpec[];
};

/** How a synced storage key merges two devices' values (docs/extensions.md, "Syncing storage"). */
export type SyncMerge = "max" | "min" | "union" | "sum" | "latest";
/** A field's rule inside an object rule: a merge, or another object rule. */
export type SyncFieldRule = SyncMerge | SyncObjectRule;
/** An object merged key by key: the `fields` listed by their rules, every other one by `each` (`latest` without it); at least one of the two. */
export type SyncObjectRule = { fields: Record<string, SyncFieldRule>; each?: SyncFieldRule } | { fields?: Record<string, SyncFieldRule>; each: SyncFieldRule };
/** A key's rule in `Manifest.sync`: a merge, an object rule, or `local` (never synced). */
export type SyncRule = SyncMerge | "local" | SyncObjectRule;

/**
 * One board in `Manifest.leaderboards`. `id` is `[a-z0-9_-]` segments
 * joined by `/`; a `*` segment matches one segment of a posted board, and
 * `{1}` in the title is what it matched (`stage/*`, "Stage {1}").
 */
export type LeaderboardSpec = {
  id: string;
  title: string;
  /** `desc`: higher is better; `asc`: lower is (a time to clear). */
  order: "asc" | "desc";
  /** How a value shows: `points`, `time` (seconds, `1:01.20`), `moves`. */
  format: "points" | "time" | "moves";
  /** `all` (the default), or a board that starts again every UTC `day` or `week`. */
  period?: "all" | "day" | "week";
  /** Values outside are refused. */
  min?: number;
  max?: number;
};

/** What a posted score did (`leaderboard.post`, the kit's `pal.score`): the player's best on the board, its rank and the board's size; offline, `queued` with the local best, sent later. */
export type ScoreResult = { best: number; rank: number | null; total: number | null; queued?: true };
/** One row of a board: `name` is the player's handle, or a generated "Teal Fox" for an `anon` one; `me` marks the asking player's. */
export type LeaderboardRow = { rank: number; name: string; anon: boolean; value: number; at: number; me: boolean; replay?: string };
/** What a posted score carries besides its value: `replay`, the game's own record of how it was made (protocol 7). */
export type ScoreOptions = { replay?: string };
/** A board row's replay as `leaderboard.replay` reads it: `data` as the game posted it. */
export type ReplayData = { board: string; value: number; name: string; anon: boolean; at: number; data: string };
/** A board as `leaderboard.get` answers it: the top 50, and the asking player's own row (null when they have none). `board` is null where there is no server (the kit outside pal and play.cagdas.io). */
export type Leaderboard = {
  board: { id: string; title: string; order: "asc" | "desc"; format: "points" | "time" | "moves"; period: "all" | "day" | "week" } | null;
  rows: LeaderboardRow[];
  me: LeaderboardRow | null;
};
/** Which slice of a board to read: the period (the declared one by default) and `anon: false` to hide anonymous players (ranks then count only what is shown). */
export type LeaderboardQuery = { period?: "all" | "day" | "week"; anon?: boolean };
/** The user's account as an extension sees it: never the email. */
export type AccountInfo = { signedIn: boolean; handle: string | null };
/** `storage/changed` (core to host): sync changed a stored value of the extension's; `value` null is removed. */
export type StorageChanged = { extension: string; key: string; value: unknown };

/**
 * `extension/loaded` (host to core): one per loaded instance. `extension`
 * is the instance key (the bare name for the default and for a non-`multi`
 * extension), `name` the manifest's; `instance` is what the config named
 * it, defaults resolved (`tint` and `badge` absent for the default, which
 * keeps the plain tile). `extension/error` and `extension/removed` carry
 * `extension` the same way.
 */
export type ExtensionLoaded = {
  extension: string;
  name: string;
  root: string;
  instance: { key: string; title?: string; tint?: TileColorName; badge?: string; isDefault: boolean };
  palettes: PaletteMeta[];
  bar: BarMeta[];
  manifest: Manifest;
  warnings: string[];
};

/**
 * `extension/disabled` (host to core): the extension is turned off (`[store]
 * disabled`), so it is found but not loaded; its manifest rides along so
 * Settings can list it with an Enable switch. One that was loaded is
 * `extension/removed` first (each instance of a `multi` one).
 */
export type ExtensionDisabled = { extension: string; root: string; manifest: Manifest };

/** `disabled/changed` (core to host): every extension turned off now. The host loads the ones no longer listed and parks the newly listed. `core/store.disabled` answers the same list at start. */
export type DisabledChanged = { names: string[] };

/**
 * `reload {extension}` (core to host): rediscovers the name across the
 * roots and loads it, answering once that load finished: `loaded` (a
 * `multi` extension: any instance), the load's `error` (a `multi` one: the
 * first instance's), the `root` it came from. `disabled` when it is turned
 * off (not loaded, not an error). The core sends it after swapping a
 * directory, to learn whether the new build loaded.
 */
export type Reload = { extension: string };
export type Reloaded = { loaded: boolean; error?: string; root?: string; disabled?: true };

/** Resolved values one extension sees: manifest defaults with the file's keys on top. */
export type ResolvedSettings = { settings: Record<string, unknown>; palettes: Record<string, Record<string, unknown>> };

/** `settings/changed`, core to host: every extension's resolved values (or the ones that changed). */
export type SettingsChanged = { extensions: Record<string, ResolvedSettings> };

/**
 * What `hello` and `extension/loaded` (host to core) say about a palette:
 * the flags the core and the UI need without the code, the manifest's
 * `title` and `ttl` merged over the code's (`checkPalettes`, manifest.ts).
 * Both messages carry `warnings: string[]` next to `palettes`: where the
 * manifest and the code disagreed, empty when they did not.
 */
export type PaletteMeta = Pick<PaletteBase, "icon" | "columns" | "placeholder" | "showDetail" | "filters" | "ttl" | "tier" | "actions"> & {
  name: string;
  title: string;
  live: boolean;
  /** Also true for a view palette: nothing of it is indexed. */
  input: boolean;
  /** `view`: the palette answers `view(ctx)`; the UI opens it as a view level. */
  view?: "list" | "grid" | "view";
  /** The palette answers `detail(id)`. */
  detail?: "lazy";
  /** The palette lists inline at the root for queries its `match` accepts (the host matches; a string `match` rides along for the store). */
  inline?: true;
  match?: string;
  /** `ask`: an "Ask <title>" row (`fallbackTitle` when given); `rows`: the palette answers `fallback(query)` itself. */
  fallback?: "ask" | "rows";
  fallbackTitle?: string;
  /** The palette answers `suggest()` for the root's "Now" section. */
  suggest?: true;
  /** Tab (and a bare `x` with nothing typed) marks rows (`Palette.multi`). */
  multi?: true;
  /** Extra words the palette's row at the root answers to: the manifest's `keywords` and the palette's own, once each; with the titles they are the source's path, which names its rows too (`gh pal`). */
  keywords?: string[];
  /** The first listing of a run waits for the first panel show (`true`) or the user's first visit to the palette (`"visit"`; `Palette.lazy`); the cached rows restore either way. */
  lazy?: true | "visit";
  /** A view palette: seconds between re-asks of `view(ctx)` while its level is open (`Palette.refresh`, the manifest's first). */
  refresh?: number;
  /** A view palette: the triggers that re-ask it while open (`Palette.on`, the manifest's first). */
  on?: ViewTrigger[];
  /** The switcher chord the manifest suggests (`ManifestPalette.hold`); the config's `hold` wins. */
  hold?: string;
  /** `ManifestPalette.tap`: the switcher's quick tap is this palette's. */
  tap?: true;
  /** `ManifestPalette.dialog`: the file dialog hint opens this palette. */
  dialog?: true;
  /** `ManifestPalette.text`: its rows are offered for a text selected or shared on a phone. */
  text?: true;
  /** `ManifestPalette.remember`: picks are not remembered (absent means they are, unless the palette is input). */
  remember?: false;
  /** `ManifestPalette.front`: the apps in front that put its rows first at the root. */
  front?: string[];
};
