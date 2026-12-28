// A `View` (protocol.ts) checked before it leaves the host, so the UI only
// ever sees a tree it can draw (a `Form` and a `BarItem` likewise): a node
// count and depth it can lay out in one frame, action ids that cannot
// shadow the shell's, image sources it may load, one surface page of its own. A node of an unknown type
// is left in (the UI skips it, so an older app still draws the rest); a
// tree over the limits is an error the extension sees, since a silently
// trimmed board would mislead. The host runs these on every answer; an
// extension's own tests can run them too (`checkView(render(state))`).
import type { Action, BarItem, BarMenu, BarMenuNode, Form, View, ViewNode } from "./protocol.ts";

/** Nodes in one tree: a board is tens, a table hundreds; past this the UI would spend the frame on layout. */
export const MAX_NODES = 2000;
/** Nesting: every level is a flex box; deeper than this is a bug, not a layout. */
export const MAX_DEPTH = 24;
/** The shell's own action ids (`pal:settings`, ...): an extension's must not collide. */
export const SHELL_PREFIX = "pal:";
/** What an `image` node may load: the app's icon scheme, or a picture the extension made itself. */
export const IMAGE_SRC = /^(icon:\/\/|data:image\/)/;

const TAG_COLORS = new Set(["grey", "blue", "green", "amber", "red", "violet", "pink", "teal"]);
const TILE_COLORS = new Set([...TAG_COLORS, "neutral", "accent"]);
/** A colour of the extension's own (`HexColor`): `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`. */
export const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const DIRECTIONS = new Set(["right", "down", "up", "left"]);
const TILE_FILLS = new Set(["solid", "soft", "outline"]);
const SURFACES = new Set(["sunken", "elevated"]);
const ENTERS = new Set(["fade", "slide-up", "slide-down", "slide-left", "slide-right", "flip", "pop"]);
const EXITS = new Set(["fade", "none"]);
const ALIGNS = new Set(["start", "center", "end"]);

/**
 * A `surface` node's `src`: a file inside the extension's folder, as the
 * app's `ext://` scheme serves it (app/src-tauri/src/surface.rs), which
 * refuses anything else anyway: relative, no scheme, no empty, `.`, `..`
 * or dotfile segment, no backslash.
 */
export const isSurfaceSrc = (src: unknown): src is string =>
  typeof src === "string" && !/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.includes("\\") && src.split("/").every((s) => s !== "" && !s.startsWith("."));

const isPx = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x >= 0;
/** `Action.shortcut` as a list: one string, an array of them, or none. */
export const shortcutsOf = (a: { shortcut?: string | string[] }): string[] => (a.shortcut === undefined ? [] : Array.isArray(a.shortcut) ? a.shortcut : [a.shortcut]);

/** A view's or a show's actions: ids of the extension's own, once each, with well-formed keys. Returns the ids. */
function checkActions(actions: unknown, where: string): Set<string> {
  if (!Array.isArray(actions)) throw new Error(`${where}: actions must be an array`);
  const ids = new Set<string>();
  for (const a of actions as Action[]) {
    if (!a || typeof a.id !== "string" || !a.id) throw new Error(`${where}: an action has no id`);
    if (a.id.startsWith(SHELL_PREFIX)) throw new Error(`${where}: action id "${a.id}" is the shell's (${SHELL_PREFIX} is reserved)`);
    if (ids.has(a.id)) throw new Error(`${where}: action id "${a.id}" twice`);
    ids.add(a.id);
    if (a.shortcut !== undefined && (!shortcutsOf(a).length || !shortcutsOf(a).every((k) => typeof k === "string" && k))) throw new Error(`${where}: action "${a.id}" shortcut must be a key or a list of keys`);
    if (a.hidden !== undefined && a.hidden !== true) throw new Error(`${where}: action "${a.id}" hidden must be true`);
  }
  return ids;
}

/** Throws with the place and the reason; returns the view untouched. */
export function checkView(v: unknown, where = "view"): View {
  if (!v || typeof v !== "object") throw new Error(`${where}: not an object`);
  const view = v as View;
  if (!view.tree || typeof view.tree !== "object") throw new Error(`${where}: no tree`);
  const ids = checkActions(view.actions, where);
  if (view.keys !== undefined && view.keys !== "actions") throw new Error(`${where}: keys must be "actions"`);
  if (view.input !== undefined) {
    const inp = view.input;
    if (!inp || typeof inp !== "object") throw new Error(`${where}: input must be an object`);
    if (typeof inp.submit !== "string" || !ids.has(inp.submit)) throw new Error(`${where}: input.submit must be the id of one of the view's actions`);
    if (inp.cancel !== undefined && (typeof inp.cancel !== "string" || !ids.has(inp.cancel))) throw new Error(`${where}: input.cancel must be the id of one of the view's actions`);
    if (inp.value !== undefined && typeof inp.value !== "string") throw new Error(`${where}: input.value must be a string`);
    if (inp.placeholder !== undefined && typeof inp.placeholder !== "string") throw new Error(`${where}: input.placeholder must be a string`);
  }
  const clicked = checkTree(view.tree, ids, where, "tree");
  for (const a of view.actions) if (a.hidden && !shortcutsOf(a).length && !clicked.has(a.id)) throw new Error(`${where}: action "${a.id}" is hidden and has no shortcut, and no node runs it on a click, so nothing could`);
  if (view.touch !== undefined) {
    const t = view.touch;
    if (!t || typeof t !== "object" || !t.tree || typeof t.tree !== "object") throw new Error(`${where}: touch has no tree`);
    const all = new Set([...ids, ...(t.actions !== undefined ? checkActions(t.actions, `${where} touch`) : [])]);
    if (t.bar !== undefined && (!Array.isArray(t.bar) || t.bar.length > 3 || !t.bar.every((b) => b && all.has(b.action) && (b.glyph === undefined || typeof b.glyph === "string")))) throw new Error(`${where}: touch.bar must be up to three { action, glyph? } of the view's actions`);
    checkTree(t.tree, all, where, "touch");
  }
  return view;
}

const isSwipe = (s: unknown, ids: Set<string>): boolean => {
  const x = s as { action?: unknown; title?: unknown; glyph?: unknown; color?: unknown } | null;
  return !!x && typeof x === "object" && typeof x.action === "string" && ids.has(x.action) && typeof x.title === "string" && (x.glyph === undefined || typeof x.glyph === "string") && (x.color === undefined || TAG_COLORS.has(String(x.color)));
};

/** One tree of a view, its nodes' actions among `ids`; answers the ids some node runs on a click: a hidden action reached this way needs no shortcut. */
function checkTree(tree: ViewNode, ids: Set<string>, where: string, root: string): Set<string> {
  let count = 0, surfaces = 0;
  const moving = new Set<string>();
  const clicked = new Set<string>();
  const marks = new Set<string>();
  const walk = (n: ViewNode, depth: number, path: string) => {
    if (!n || typeof n !== "object" || typeof (n as { type?: unknown }).type !== "string") throw new Error(`${where}: ${path} is not a node`);
    if (++count > MAX_NODES) throw new Error(`${where}: more than ${MAX_NODES} nodes`);
    if (depth > MAX_DEPTH) throw new Error(`${where}: ${path} is nested deeper than ${MAX_DEPTH}`);
    if (n.action !== undefined) {
      if (typeof n.action !== "string" || !ids.has(n.action)) throw new Error(`${where}: ${path} action "${String(n.action)}" is none of the view's actions`);
      clicked.add(n.action);
    }
    if (n.hold !== undefined && (typeof n.hold !== "string" || !ids.has(n.hold))) throw new Error(`${where}: ${path} hold "${String(n.hold)}" is none of the view's actions`);
    if (n.swipe !== undefined && (!n.swipe || typeof n.swipe !== "object" || n.type !== "stack" || ![n.swipe.left, n.swipe.right].every((x) => x === undefined || isSwipe(x, ids)))) throw new Error(`${where}: ${path} swipe must be a stack's { left?, right? }, each { action, title, glyph?, color? } with one of the view's actions`);
    if (n.selected !== undefined && n.selected !== true) throw new Error(`${where}: ${path} selected must be true`);
    if (n.mark !== undefined) {
      if (typeof n.mark !== "string" || !n.mark) throw new Error(`${where}: ${path} mark must be a row id`);
      if (marks.has(n.mark)) throw new Error(`${where}: ${path} mark "${n.mark}" is used elsewhere in the tree (a mark must be unique in the view)`);
      marks.add(n.mark);
    }
    const t = n.transition;
    if (t !== undefined) {
      if (!t || typeof t !== "object") throw new Error(`${where}: ${path} transition must be an object`);
      if (t.enter !== undefined && !ENTERS.has(t.enter)) throw new Error(`${where}: ${path} has an unknown enter "${t.enter}"`);
      if (t.exit !== undefined && !EXITS.has(t.exit)) throw new Error(`${where}: ${path} has an unknown exit "${t.exit}"`);
      if (t.delay !== undefined && !isPx(t.delay)) throw new Error(`${where}: ${path} delay must be a number of steps`);
      if (t.move !== undefined && t.move !== true) throw new Error(`${where}: ${path} move must be true`);
      if (t.move) {
        if (typeof n.key !== "string") throw new Error(`${where}: ${path} moves but has no key`);
        if (moving.has(n.key)) throw new Error(`${where}: ${path} moves but its key "${n.key}" is used elsewhere in the tree (a move key must be unique in the whole tree)`);
        moving.add(n.key);
      }
    }
    if (n.type === "image" && !IMAGE_SRC.test(n.src)) throw new Error(`${where}: ${path} image src must be icon:// or data:image/`);
    if (n.type === "surface") {
      if (++surfaces > 1) throw new Error(`${where}: ${path} is a second surface (one per view)`);
      if (!isSurfaceSrc(n.src)) throw new Error(`${where}: ${path} surface src must be a path inside the extension's folder ("surface/index.html"): relative, no "..", no scheme`);
    }
    if (n.type === "tile") {
      if (!isPx(n.width) || !isPx(n.height)) throw new Error(`${where}: ${path} tile needs width and height in px`);
      if (n.color !== undefined && !TILE_COLORS.has(n.color) && !(typeof n.color === "string" && HEX_COLOR.test(n.color))) throw new Error(`${where}: ${path} tile has an unknown color "${n.color}" (a tag colour, neutral, accent, or #hex)`);
      if (n.fill !== undefined && !TILE_FILLS.has(n.fill)) throw new Error(`${where}: ${path} tile has an unknown fill "${n.fill}"`);
    }
    if (n.type === "gradient") {
      if (!isPx(n.width) || !isPx(n.height)) throw new Error(`${where}: ${path} gradient needs width and height in px`);
      if (!Array.isArray(n.layers) || !n.layers.length) throw new Error(`${where}: ${path} gradient needs layers`);
      n.layers.forEach((l, i) => {
        if (!l || !Array.isArray(l.stops) || l.stops.length < 2) throw new Error(`${where}: ${path} gradient layer ${i} needs at least two stops`);
        for (const c of l.stops) if (typeof c !== "string" || !HEX_COLOR.test(c)) throw new Error(`${where}: ${path} gradient layer ${i} has a stop that is not a #hex colour`);
        if (l.direction !== undefined && !DIRECTIONS.has(l.direction)) throw new Error(`${where}: ${path} gradient layer ${i} has an unknown direction "${l.direction}"`);
      });
      if (n.fill !== undefined && !(typeof n.fill === "string" && HEX_COLOR.test(n.fill))) throw new Error(`${where}: ${path} gradient fill must be a #hex colour`);
      if (n.marker !== undefined) {
        const m = n.marker as { x?: unknown; y?: unknown } | null;
        const unit = (v: unknown) => typeof v === "number" && v >= 0 && v <= 1;
        if (!m || !unit(m.x) || !unit(m.y)) throw new Error(`${where}: ${path} gradient marker must be { x, y } in 0..1`);
      }
    }
    if (n.type === "text") {
      if (n.width !== undefined && !isPx(n.width)) throw new Error(`${where}: ${path} text width must be px`);
      if (n.minWidth !== undefined && !isPx(n.minWidth)) throw new Error(`${where}: ${path} text minWidth must be px`);
      if (n.lines !== undefined && !(Number.isInteger(n.lines) && n.lines > 0)) throw new Error(`${where}: ${path} text lines must be a positive whole number`);
      if (n.align !== undefined && !ALIGNS.has(n.align)) throw new Error(`${where}: ${path} text has an unknown align "${n.align}"`);
    }
    if ((n.type === "progress" || n.type === "slider") && n.color !== undefined && !TAG_COLORS.has(n.color) && !(typeof n.color === "string" && HEX_COLOR.test(n.color))) throw new Error(`${where}: ${path} ${n.type} has an unknown color "${n.color}" (a tag colour or #hex)`);
    if (n.type === "slider" && !(typeof n.value === "number" && n.value >= 0 && n.value <= 1)) throw new Error(`${where}: ${path} slider value must be 0..1`);
    if (n.type === "switch") {
      if (typeof n.on !== "boolean") throw new Error(`${where}: ${path} switch needs on (a boolean)`);
      if (n.color !== undefined && !TAG_COLORS.has(n.color)) throw new Error(`${where}: ${path} switch has an unknown color "${n.color}"`);
    }
    if (n.type === "image" && n.dot !== undefined && !TAG_COLORS.has(n.dot)) throw new Error(`${where}: ${path} image has an unknown dot colour "${n.dot}"`);
    if (n.type === "stack") {
      if (!Array.isArray(n.children)) throw new Error(`${where}: ${path} stack has no children`);
      if (n.surface !== undefined && !SURFACES.has(n.surface) && !(typeof n.surface === "string" && HEX_COLOR.test(n.surface))) throw new Error(`${where}: ${path} stack has an unknown surface "${n.surface}" (sunken, elevated or #hex)`);
      if (n.radius !== undefined && typeof n.radius !== "boolean") throw new Error(`${where}: ${path} stack radius must be a boolean`);
      if (n.flex !== undefined && !(typeof n.flex === "number" && Number.isFinite(n.flex) && n.flex > 0)) throw new Error(`${where}: ${path} stack flex must be a positive number`);
      if ((n.width !== undefined && !isPx(n.width)) || (n.height !== undefined && !isPx(n.height))) throw new Error(`${where}: ${path} stack width and height must be px`);
      const keys = new Set<string>();
      n.children.forEach((c, i) => {
        const k = (c as { key?: unknown })?.key;
        if (typeof k === "string") {
          if (keys.has(k)) throw new Error(`${where}: ${path} has two children keyed "${k}"`);
          keys.add(k);
        }
        walk(c, depth + 1, `${path}/${k ?? i}`);
      });
    }
  };
  walk(tree, 0, root);
  return clicked;
}

/** Field kinds the UI draws; anything else is refused, since an undrawn field would submit nothing. */
const FIELD_KINDS = new Set(["text", "textarea", "password", "select", "checkbox"]);

/**
 * A `Form` (protocol.ts) checked like a view: fields the UI can draw with
 * unique ids, a submit id that is not the shell's, `errors` keyed by
 * field. Throws with the place and the reason; returns the form untouched.
 */
export function checkForm(f: unknown, where = "form"): Form {
  if (!f || typeof f !== "object") throw new Error(`${where}: not an object`);
  const form = f as Form;
  if (typeof form.title !== "string") throw new Error(`${where}: no title`);
  if (!Array.isArray(form.fields) || form.fields.length === 0) throw new Error(`${where}: no fields`);
  const ids = new Set<string>();
  form.fields.forEach((x, i) => {
    if (!x || typeof x.id !== "string" || !x.id) throw new Error(`${where}: field ${i} has no id`);
    if (!FIELD_KINDS.has(x.kind)) throw new Error(`${where}: field "${x.id}" has an unknown kind "${x.kind}"`);
    if (x.kind === "select" && !Array.isArray(x.options)) throw new Error(`${where}: field "${x.id}" needs options`);
    if (ids.has(x.id)) throw new Error(`${where}: field id "${x.id}" twice`);
    ids.add(x.id);
  });
  if (!form.submit || typeof form.submit.id !== "string" || !form.submit.id) throw new Error(`${where}: submit has no id`);
  if (form.submit.id.startsWith(SHELL_PREFIX)) throw new Error(`${where}: submit id "${form.submit.id}" is the shell's (${SHELL_PREFIX} is reserved)`);
  if (form.errors !== undefined) {
    if (!form.errors || typeof form.errors !== "object") throw new Error(`${where}: errors must be an object`);
    for (const k of Object.keys(form.errors)) if (!ids.has(k)) throw new Error(`${where}: an error for "${k}", which is no field`);
  }
  return form;
}

/** An `Effect` answered by `pick`, `onAction` or `onOpen`: a `view` or `form` in it is checked like a direct answer, since the UI draws it the same way. Returns the effect untouched. */
export function checkEffect<T>(r: T, where: string): T {
  if (r && typeof r === "object") {
    const e = r as { view?: unknown; form?: unknown; show?: { actions?: unknown } };
    if (e.view !== undefined) checkView(e.view, `${where} view`);
    if (e.show && typeof e.show === "object" && e.show.actions !== undefined) checkActions(e.show.actions, `${where} show`);
    if (e.form !== undefined) checkForm(e.form, `${where} form`);
  }
  return r;
}

// ---- bar items --------------------------------------------------------------

/** `BarItem.title` at most this long: the menu bar has no truncation of its own. */
export const MAX_BAR_TITLE = 64;
/** Segments on one item: the prs strip has five. */
export const MAX_BAR_SEGMENTS = 8;
/** A glance card's lines under its text (`BarItem.glance.lines`): the card is one row of the panel, a few lines tall. */
export const MAX_GLANCE_LINES = 3;
/** Nodes in one item's menu, submenus included: a screenful of commands. */
export const MAX_BAR_MENU_NODES = 64;
/** Submenus inside submenus: deeper is a palette's job. */
export const MAX_BAR_SUBMENU_DEPTH = 3;

const BAR_COLORS = new Set(["grey", "blue", "green", "amber", "red", "violet", "pink", "teal", "text", "muted", "accent", "destructive"]);
const BAR_NODE_TYPES = new Set(["item", "section", "submenu", "separator"]);

/**
 * A `BarItem` (protocol.ts) checked before it leaves the host, on every
 * `render` answer and every `bar.update`: the title, segment and menu
 * limits above, action ids that cannot shadow the shell's, a `{ view }`
 * menu through `checkView`. Throws with the place and the reason; returns
 * the item untouched.
 */
export function checkBarItem(v: unknown, where = "bar"): BarItem {
  if (!v || typeof v !== "object") throw new Error(`${where}: not an object`);
  const item = v as BarItem;
  if (item.title !== undefined && typeof item.title !== "string") throw new Error(`${where}: title must be a string`);
  if (item.title && item.title.length > MAX_BAR_TITLE) throw new Error(`${where}: title longer than ${MAX_BAR_TITLE} chars`);
  if (item.badge !== undefined && item.badge !== "dot" && !(typeof item.badge === "number" && Number.isFinite(item.badge))) throw new Error(`${where}: badge must be a number or "dot"`);
  if (item.color !== undefined && !BAR_COLORS.has(item.color)) throw new Error(`${where}: unknown color "${item.color}"`);
  if (item.progress !== undefined && !(typeof item.progress === "number" && item.progress >= 0 && item.progress <= 1)) throw new Error(`${where}: progress must be 0..1`);
  if (item.refresh !== undefined && !(typeof item.refresh === "number" && item.refresh > 0)) throw new Error(`${where}: refresh must be seconds > 0`);
  if (item.background !== undefined && (typeof item.background !== "string" || !item.background.trim())) throw new Error(`${where}: background must be a colour`);
  for (const key of ["icon_size", "label_size", "icon_width"] as const) {
    const value = item[key];
    if (value !== undefined && !(typeof value === "number" && Number.isFinite(value) && value > 0)) throw new Error(`${where}: ${key} must be a positive number`);
  }
  if (item.position !== undefined && (typeof item.position !== "string" || !item.position.trim())) throw new Error(`${where}: position must be a non-empty string`);
  if (item.scroll !== undefined) {
    if (!item.scroll || typeof item.scroll !== "object") throw new Error(`${where}: scroll must have up and down actions`);
    for (const direction of ["up", "down"] as const) {
      const action = item.scroll[direction];
      if (typeof action !== "string" || !/^[a-zA-Z0-9:_-]+$/.test(action)) throw new Error(`${where}: scroll ${direction} must be an action id`);
    }
  }
  if (item.click !== undefined && item.click !== "open") throw new Error(`${where}: click must be "open"`);
  if (item.glance !== undefined) {
    const lines = item.glance?.lines;
    if (!item.glance || typeof item.glance !== "object" || (lines !== undefined && !Array.isArray(lines))) throw new Error(`${where}: glance must be { lines }`);
    if ((lines?.length ?? 0) > MAX_GLANCE_LINES) throw new Error(`${where}: more than ${MAX_GLANCE_LINES} glance lines`);
    for (const l of lines ?? []) {
      if (!l || typeof l.text !== "string" || !l.text) throw new Error(`${where}: a glance line has no text`);
      if (l.action !== undefined && (typeof l.action !== "string" || !l.action)) throw new Error(`${where}: a glance line's action must be an action id`);
    }
  }
  if (item.segments !== undefined) {
    if (!Array.isArray(item.segments)) throw new Error(`${where}: segments must be an array`);
    if (item.segments.length > MAX_BAR_SEGMENTS) throw new Error(`${where}: more than ${MAX_BAR_SEGMENTS} segments`);
    const ids = new Set<string>();
    for (const s of item.segments) {
      if (!s || typeof s.id !== "string" || !s.id) throw new Error(`${where}: a segment has no id`);
      if (ids.has(s.id)) throw new Error(`${where}: segment id "${s.id}" twice`);
      ids.add(s.id);
      if (s.color !== undefined && !BAR_COLORS.has(s.color)) throw new Error(`${where}: segment "${s.id}" has an unknown color "${s.color}"`);
      if (s.icon !== undefined && typeof s.icon !== "string") {
        const image = (s.icon as { image?: unknown } | null)?.image;
        if (typeof image !== "string" || !(IMAGE_SRC.test(image) || image.startsWith("/"))) throw new Error(`${where}: segment "${s.id}"'s icon is a glyph or { image } (icon://, data:image/, an absolute path)`);
      }
    }
  }
  if (item.menu !== undefined) checkBarMenu(item.menu, where);
  if (item.states !== undefined) {
    if (!item.states || typeof item.states !== "object" || Array.isArray(item.states)) throw new Error(`${where}: states must be an object of scalars`);
    for (const [k, v] of Object.entries(item.states)) {
      if (!/^[a-z0-9_]+$/.test(k)) throw new Error(`${where}: state "${k}" is not a name (lowercase letters, digits, _)`);
      if (!(v === null || ["boolean", "number", "string"].includes(typeof v))) throw new Error(`${where}: state "${k}" must be a boolean, a number, a string or null`);
    }
  }
  // The shape `show = "always"` draws while hidden: the same title and menu limits, since it lands on the strip as an item.
  if (item.empty !== undefined) {
    const e = item.empty;
    if (!e || typeof e !== "object") throw new Error(`${where}: empty must be an object`);
    if (e.title !== undefined && typeof e.title !== "string") throw new Error(`${where}: empty title must be a string`);
    if (e.title && e.title.length > MAX_BAR_TITLE) throw new Error(`${where}: empty title longer than ${MAX_BAR_TITLE} chars`);
    if (e.menu !== undefined) checkBarMenu(e.menu, `${where} empty`);
  }
  return item;
}

function checkBarMenu(m: BarMenu, where: string) {
  if (Array.isArray(m)) {
    let count = 0;
    const ids = new Set<string>();
    const walk = (nodes: BarMenuNode[], depth: number, path: string) => {
      if (!Array.isArray(nodes)) throw new Error(`${where}: ${path} children must be an array`);
      nodes.forEach((n, i) => {
        const p = `${path}/${i}`;
        if (!n || typeof n !== "object" || !BAR_NODE_TYPES.has(n.type)) throw new Error(`${where}: ${p} is not a menu node`);
        if (++count > MAX_BAR_MENU_NODES) throw new Error(`${where}: more than ${MAX_BAR_MENU_NODES} menu nodes`);
        if (n.type === "item") {
          if (typeof n.id !== "string" || !n.id) throw new Error(`${where}: ${p} has no id`);
          if (typeof n.title !== "string") throw new Error(`${where}: ${p} has no title`);
          if (ids.has(n.id)) throw new Error(`${where}: menu id "${n.id}" twice`);
          ids.add(n.id);
          const action = n.action ?? n.id;
          if (action.startsWith(SHELL_PREFIX)) throw new Error(`${where}: action id "${action}" is the shell's (${SHELL_PREFIX} is reserved)`);
        } else if (n.type === "section") {
          walk(n.children, depth, p);
        } else if (n.type === "submenu") {
          if (typeof n.title !== "string") throw new Error(`${where}: ${p} submenu has no title`);
          if (depth + 1 > MAX_BAR_SUBMENU_DEPTH) throw new Error(`${where}: ${p} submenus nested deeper than ${MAX_BAR_SUBMENU_DEPTH}`);
          walk(n.children, depth + 1, p);
        }
      });
    };
    walk(m, 0, "menu");
    return;
  }
  if (!m || typeof m !== "object") throw new Error(`${where}: menu must be nodes, { palette } or { view }`);
  if ("palette" in m) {
    if (typeof m.palette !== "string" || !m.palette) throw new Error(`${where}: menu palette must be a name`);
    if (m.extension !== undefined && typeof m.extension !== "string") throw new Error(`${where}: menu extension must be a name`);
    return;
  }
  if ("view" in m) { checkView(m.view, `${where} menu view`); return; }
  throw new Error(`${where}: menu must be nodes, { palette } or { view }`);
}
