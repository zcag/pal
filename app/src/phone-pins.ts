/**
 * What the Android app puts outside itself (docs/android.md): a row or a
 * palette as an icon on the home screen or a tile in Quick Settings, a bar
 * item as a widget, and the search widget's chips. The app draws none of
 * pal's icons, so each goes along as a picture.
 */
import { PALETTES } from "./items";
import { PHONE_APPS, tell } from "./phone";
import { isBrand } from "./ui/icons";
import type { Hit } from "./ui";
import type { Action, Icon, Item } from "./ui/types";

const PX = 144;
/** `tile` as pal draws it; `full` to the edges, for a launcher that cuts its own shape; `mono` the mark alone, which Android tints. */
type Draw = "tile" | "full" | "mono";

const picture = (src: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

/** An icon as a PNG in base64, "" when it can't be drawn. */
export async function iconPng(icon: Icon | undefined, how: Draw): Promise<string> {
  const c = Object.assign(document.createElement("canvas"), { width: PX, height: PX }).getContext("2d");
  if (!c || !icon) return "";
  try {
    if (icon.kind === "image") c.drawImage(await picture(icon.src), 0, 0, PX, PX);
    else if (icon.kind === "tile" || icon.kind === "glyph" || icon.kind === "emoji") {
      const tile = icon.kind === "tile" ? icon : undefined, mark = tile ? tile.glyph : (icon as { value: string }).value;
      if (how !== "mono") {
        const bg = tile?.bg ?? "slate";
        c.fillStyle = isBrand(bg) ? getComputedStyle(document.documentElement).getPropertyValue(`--pal-brand-${bg}`).trim() || "#5f6b7c" : bg;
        c.beginPath();
        c.roundRect(0, 0, PX, PX, how === "full" ? 0 : PX * 0.26);
        c.fill();
      }
      c.fillStyle = how === "mono" ? "#fff" : tile?.fg ?? "#fff";
      const side = PX * (how === "mono" ? 0.86 : how === "full" ? 0.42 : 0.62);
      if (tile?.svg) {
        const box = tile.box ?? 16;
        c.translate((PX - side) / 2, (PX - side) / 2);
        c.scale(side / box, side / box);
        c.fill(new Path2D(tile.svg));
      } else if (mark) {
        const font = `${Math.round(side)}px "Symbols Nerd Font Mono", sans-serif`;
        await document.fonts.load(font, mark);
        c.font = font;
        c.textAlign = "center";
        const m = c.measureText(mark);
        c.fillText(mark, PX / 2 - (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2, PX / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
      }
    } else return "";
    return c.canvas.toDataURL("image/png").split(",")[1] ?? "";
  } catch { return ""; }
}

const HOME = "pal:pin-home", TILE = "pal:pin-tile";
export const PIN_ACTIONS: Action[] = [
  { id: HOME, title: "Add to home screen", icon: { kind: "glyph", value: "＋" }, section: "Phone" },
  { id: TILE, title: "Add to Quick Settings", icon: { kind: "glyph", value: "＋" }, section: "Phone" },
];

/** A row put on the phone: `link` is what it opens or runs. */
export async function pin(item: Pick<Item, "name" | "icon">, action: string, link: string) {
  const tile = action === TILE;
  tell(tile ? "pinTile" : "pinHome", JSON.stringify({ title: item.name, link, icon: await iconPng(item.icon, tile ? "mono" : "full") }));
}

/** A bar item's own ways out: a widget of it, or a tile that says what it says. */
export async function pinBar(key: string, title: string, icon: Icon | undefined, as: "widget" | "tile") {
  if (as === "widget") return void tell("pinWidget", JSON.stringify({ key, title }));
  tell("pinTile", JSON.stringify({ title, key, link: `pal://bar/${key}`, icon: await iconPng(icon, "mono") }));
}

const CHIPS = 5;
let sent = "";
/** What leads the phone's home, for the search widget's chips and the icon's long-press menu; again only when it changed. */
export async function shareLead(home: Hit[]) {
  const lead = home.filter((h) => h.item.group && (h.item.palette === PALETTES || h.item.palette === PHONE_APPS)).slice(0, CHIPS).map((h) => h.item);
  const now = lead.map((i) => i.id).join();
  if (!lead.length || now === sent) return;
  sent = now;
  const palettes = lead.filter((i) => i.palette === PALETTES);
  tell("shortcuts", JSON.stringify(palettes.slice(0, 3).map((i) => ({ title: i.name, link: `pal://open/${i.id}` }))));
  tell("chips", JSON.stringify(await Promise.all(lead.map(async (i) => (i.palette === PHONE_APPS ? { title: i.name, app: i.id } : { title: i.name, link: `pal://open/${i.id}`, icon: await iconPng(i.icon, "tile") })))));
}
