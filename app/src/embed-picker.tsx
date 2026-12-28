/**
 * Which bar items an embedded strip shows (docs/embed.md): a right-click on
 * the strip (a long press on touch) opens this list under it; a flip hides or shows the
 * item at once and tells the host (`pal-bar-hide`), which keeps it for this
 * device on that site.
 */
const ROW = 30, TOUCH_ROW = 48, PAD = 8, MAX = 360, TOUCH_MAX = 2000;

/** The card's height for `n` items. */
export const pickerHeight = (n: number, touch = false) => Math.min(touch ? TOUCH_MAX : MAX, Math.max(1, n) * (touch ? TOUCH_ROW : ROW) + 2 * PAD);

type Props = { all: { key: string; title: string }[]; hidden: Set<string>; onFlip: (key: string) => void; touch?: boolean };

export function ItemPicker({ all, hidden, onFlip, touch }: Props) {
  if (!all.length) return <p className="pal-embed-picker__none">No bar items yet.</p>;
  return (
    <ul className="pal-embed-picker" data-touch={touch || undefined} aria-label="Items shown here">
      {all.map((i) => (
        <li key={i.key}>
          <label className="pal-embed-picker__row" title={i.key}>
            <input type="checkbox" checked={!hidden.has(i.key)} onChange={() => onFlip(i.key)} />
            <span className="pal-embed-picker__title">{i.title || i.key}</span>
            <span className="pal-embed-picker__key">{i.key.split("/")[0]}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}
