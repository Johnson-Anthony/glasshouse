// The arrow keys in the card display modes (Icons, Tiles, Grid), where the
// files wrap into rows of columns. Left and Right step through the files in
// the order they read, on to the next row at a row's end, as a file manager's
// icon view does; Up and Down move a row, staying in the column; Page Up and
// Page Down a screenful of rows; Home and End go to the first and last file.
// The pane measures the layout when a key is pressed (`measureGrid`), so the
// columns are the ones on screen, at any window width or zoom.

export type GridKey =
  | "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown"
  | "Home" | "End" | "PageUp" | "PageDown";

const GRID_KEYS: ReadonlySet<string> = new Set<GridKey>([
  "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown",
]);

export function isGridKey(key: string): key is GridKey {
  return GRID_KEYS.has(key);
}

/** How the cards are laid out now. */
export interface GridShape {
  /** Cards in a full row. */
  cols: number;
  /** Rows a Page Up or Page Down moves: the ones that fit the view. */
  pageRows: number;
  /** The cards run right to left, so Left is the next file. */
  rtl: boolean;
}

/** Where `key` takes the focus from card `pos` (0-based, in reading order)
 *  of `count`: another position, or `pos` when there's nowhere to go. */
export function gridMove(key: GridKey, pos: number, count: number, shape: GridShape): number {
  if (count <= 0) return 0;
  const last = count - 1;
  const at = Math.max(0, Math.min(last, pos));
  const cols = Math.max(1, Math.floor(shape.cols));
  const forward = shape.rtl ? "ArrowLeft" : "ArrowRight";
  const back = shape.rtl ? "ArrowRight" : "ArrowLeft";
  const up = (from: number) => (from - cols >= 0 ? from - cols : from);
  // Under a card of the row above a short last row there may be no card:
  // Down then goes to the last file, as file managers do, not nowhere.
  const down = (from: number) => {
    if (from + cols <= last) return from + cols;
    return Math.floor(from / cols) < Math.floor(last / cols) ? last : from;
  };
  const times = (step: (from: number) => number) => {
    let to = at;
    for (let i = Math.max(1, Math.floor(shape.pageRows)); i > 0; i--) to = step(to);
    return to;
  };
  switch (key) {
    case forward: return Math.min(last, at + 1);
    case back: return Math.max(0, at - 1);
    case "ArrowUp": return up(at);
    case "ArrowDown": return down(at);
    case "Home": return 0;
    case "End": return last;
    case "PageUp": return times(up);
    case "PageDown": return times(down);
    default: return at;
  }
}

/** A card's place, as the layout gives it. */
export interface CardBox {
  offsetTop: number;
  offsetLeft: number;
  offsetHeight: number;
}

/** The layout of `cards` (in reading order) in a view `viewHeight` tall.
 *  The cards of the first row share its top; a second row gives the
 *  distance between rows, gap included. */
export function gridShape(cards: ArrayLike<CardBox>, viewHeight: number): GridShape {
  const n = cards.length;
  if (n === 0) return { cols: 1, pageRows: 1, rtl: false };
  const top = cards[0].offsetTop;
  let cols = 1;
  while (cols < n && cards[cols].offsetTop === top) cols++;
  const pitch = cols < n ? cards[cols].offsetTop - top : cards[0].offsetHeight;
  const pageRows = pitch > 0 ? Math.max(1, Math.floor(viewHeight / pitch)) : 1;
  return { cols, pageRows, rtl: cols > 1 && cards[1].offsetLeft < cards[0].offsetLeft };
}

/** The shape of the card layout in `rowsEl` (the pane's `.rows`). Reads the
 *  first row of cards and the card after it, however many files there are. */
export function measureGrid(rowsEl: HTMLElement): GridShape {
  const cards: HTMLElement[] = [];
  for (let el = rowsEl.firstElementChild; el; el = el.nextElementSibling) {
    if (!(el instanceof HTMLElement) || !el.classList.contains("row")) continue;
    cards.push(el);
    if (el.offsetTop !== cards[0].offsetTop) break;
  }
  return gridShape(cards, rowsEl.clientHeight);
}
