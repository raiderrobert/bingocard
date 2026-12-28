/** The list of saved cards, each with a small picture of itself. */
import { SIZE, squareText, type BingoCard, type BingoState } from "./card";
import { cardInks } from "./colors";

export interface SavedEntry {
  id: string;
  state: BingoState;
  /** When it last changed, or 0 if that was never recorded. */
  updated: number;
  open: boolean;
  /** Whether this browser holds it. */
  saved: boolean;
}

const CELL = 22;
const FRAME = 4;
const SIDE = CELL * SIZE + FRAME * 2;

const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Marked squares are filled, and squares with text have a line in them. */
function drawPreview(canvas: HTMLCanvasElement, card: BingoCard, marks: boolean[]): void {
  const inks = cardInks(card.colors);
  canvas.width = canvas.height = SIDE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = inks.text;
  ctx.fillRect(0, 0, SIDE, SIDE);
  marks.forEach((marked, index) => {
    const x = FRAME + (index % SIZE) * CELL;
    const y = FRAME + Math.floor(index / SIZE) * CELL;
    ctx.fillStyle = marked ? inks.marked : inks.square;
    ctx.fillRect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);
    if (!squareText(card, index)) return;
    ctx.fillStyle = marked ? inks.onMarked : inks.text;
    ctx.fillRect(x + 5, y + CELL / 2 - 1, CELL - 10, 2);
  });
}

interface Item {
  key: string;
  row: HTMLLIElement;
}

/** Returns a function that draws the list. Rows that haven't changed are left alone. */
export function savedCards(list: HTMLElement, open: (id: string) => void): (entries: SavedEntry[]) => void {
  let items = new Map<string, Item>();

  function row({ id, state, updated, saved }: SavedEntry): HTMLLIElement {
    const made = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bingo-saved-card";
    button.dataset.card = id;
    const picture = document.createElement("canvas");
    picture.setAttribute("aria-hidden", "true");
    drawPreview(picture, state.card, state.marks);
    const words = document.createElement("span");
    const title = document.createElement("span");
    title.className = "bingo-saved-title";
    title.dir = "auto";
    title.textContent = state.card.title || "Untitled card";
    words.append(title);
    if (!saved || updated > 0) {
      const when = document.createElement("span");
      when.className = "bingo-saved-date";
      when.textContent = saved ? `Changed ${dates.format(updated)}` : "Not saved";
      words.append(when);
    }
    button.append(picture, words);
    button.addEventListener("click", () => open(id));
    made.append(button);
    return made;
  }

  return (entries) => {
    const next = new Map<string, Item>();
    for (const entry of entries) {
      const key = JSON.stringify([entry.updated, entry.saved, entry.state.card, entry.state.marks]);
      const known = items.get(entry.id);
      const item = known?.key === key ? known : { key, row: row(entry) };
      const button = item.row.firstElementChild!;
      if (entry.open) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
      next.set(entry.id, item);
    }
    items = next;
    const rows = [...next.values()].map((item) => item.row);
    if (rows.length === list.children.length && rows.every((made, index) => made === list.children[index])) return;
    const focused = list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.card : undefined;
    list.replaceChildren(...rows);
    if (focused) next.get(focused)?.row.querySelector("button")?.focus({ preventScroll: true });
  };
}
