/** Moving text around: between squares, and between the card and the ideas tray. No DOM. */
import { BingoError, CENTER, DEFAULT_FREE_TEXT, type BingoState } from "./card";

/** A square, by its place in the 25 entries, or an idea, by its place in the tray. */
export type Piece = { from: "square"; index: number } | { from: "idea"; index: number };
export type Target = number | "tray";

/** More ideas than this can't be added by hand. Text moved off the card always fits. */
export const IDEAS_LIMIT = 200;

/** Whether a square can be moved or replaced. The free center stays put. */
export function isMovable({ card }: BingoState, index: number): boolean {
  return !(card.free && index === CENTER);
}

const movable = (state: BingoState) => state.card.squares.map((_, index) => index).filter((index) => isMovable(state, index));

/** Drops a piece on a square or the tray. Null when that changes nothing. */
export function drop(state: BingoState, piece: Piece, target: Target): { state: BingoState; message: string } | null {
  if (target !== "tray" && !isMovable(state, target)) return null;
  const next = structuredClone(state);
  const { squares } = next.card;
  const { marks, ideas } = next;

  if (piece.from === "idea") {
    const idea = ideas[piece.index];
    if (target === "tray" || idea === undefined) return null;
    ideas.splice(piece.index, 1);
    const replaced = squares[target];
    if (replaced) ideas.unshift(replaced);
    squares[target] = idea;
    marks[target] = false;
    return { state: next, message: replaced ? "Placed. The old one is back in your ideas." : "Placed." };
  }

  const { index } = piece;
  if (!isMovable(state, index) || target === index) return null;
  if (target === "tray") {
    if (!squares[index]) return null;
    ideas.unshift(squares[index]);
    squares[index] = "";
    marks[index] = false;
    return { state: next, message: "Moved to your ideas." };
  }
  [squares[index], squares[target]] = [squares[target], squares[index]];
  [marks[index], marks[target]] = [marks[target], marks[index]];
  return { state: next, message: squares[index] ? "Swapped." : "Moved." };
}

/** Puts ideas into the empty squares, in order. */
export function fillEmpty(state: BingoState): { state: BingoState; message: string } {
  if (state.ideas.length === 0) throw new BingoError("Add some ideas first.");
  const empty = movable(state).filter((index) => !state.card.squares[index]);
  if (empty.length === 0) throw new BingoError("There are no empty squares.");
  const next = structuredClone(state);
  const filled = empty.slice(0, state.ideas.length);
  for (const index of filled) {
    next.card.squares[index] = next.ideas.shift()!;
    next.marks[index] = false;
  }
  const left = empty.length - filled.length;
  return { state: next, message: `Filled ${count(filled.length, "square")}.${left ? ` ${left} still empty.` : ""}` };
}

/** Mixes every square but the free center. Marks go with their text. */
export function shuffle(state: BingoState, random: () => number = Math.random): BingoState {
  const next = structuredClone(state);
  const { squares } = next.card;
  const places = movable(state);
  for (let last = places.length - 1; last > 0; last -= 1) {
    const [a, b] = [places[last], places[Math.floor(random() * (last + 1))]];
    [squares[a], squares[b]] = [squares[b], squares[a]];
    [next.marks[a], next.marks[b]] = [next.marks[b], next.marks[a]];
  }
  return next;
}

/** Turns the free center on or off. The square's own text and the free wording are both kept. */
export function setFree(state: BingoState, free: boolean): BingoState {
  const next = structuredClone(state);
  next.card.free = free;
  if (free && !next.card.freeText) next.card.freeText = DEFAULT_FREE_TEXT;
  next.marks[CENTER] = free;
  return next;
}

/** Adds ideas to the top of the tray, in the order given. */
export function addIdeas(state: BingoState, ideas: string[]): BingoState {
  return { ...structuredClone(state), ideas: [...ideas, ...state.ideas] };
}

function count(number: number, noun: string): string {
  return `${number} ${noun}${number === 1 ? "" : "s"}`;
}
