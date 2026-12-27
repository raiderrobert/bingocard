import { describe, expect, it } from "vitest";
import { addIdeas, drop, fillEmpty, setFree, shuffle } from "./board";
import { blankCard, CENTER, freshState, SQUARES, type BingoState } from "./card";

const full = (free = true): BingoState => {
  const state = freshState({ ...blankCard(), free, squares: Array.from({ length: SQUARES }, (_, index) => (free && index === CENTER ? "" : `S${index}`)) });
  return { ...state, ideas: ["I0", "I1"] };
};
/** Every piece of text and its mark, in no particular order. */
const texts = ({ card, marks, ideas }: BingoState) => [...card.squares.map((text, index) => `${text}:${marks[index]}`), ...ideas].sort();

describe("drop", () => {
  it("swaps two squares with their marks, and leaves the original alone", () => {
    const state = full();
    state.marks[3] = true;
    const before = structuredClone(state);
    const next = drop(state, { from: "square", index: 3 }, 20)!.state;
    expect([next.card.squares[3], next.card.squares[20]]).toEqual(["S20", "S3"]);
    expect([next.marks[3], next.marks[20]]).toEqual([false, true]);
    expect(texts(next)).toEqual(texts(state));
    expect(state).toEqual(before);
  });

  it("puts an idea on a square and the old text back on top of the tray", () => {
    const state = full();
    state.marks[5] = true;
    const next = drop(state, { from: "idea", index: 1 }, 5)!.state;
    expect(next.card.squares[5]).toBe("I1");
    expect(next.marks[5]).toBe(false);
    expect(next.ideas).toEqual(["S5", "I0"]);
    state.card.squares[5] = "";
    expect(drop(state, { from: "idea", index: 0 }, 5)).toMatchObject({ message: "Placed.", state: { ideas: ["I1"] } });
  });

  it("empties a square into the tray", () => {
    const next = drop(full(), { from: "square", index: 0 }, "tray")!.state;
    expect(next.card.squares[0]).toBe("");
    expect(next.ideas).toEqual(["S0", "I0", "I1"]);
  });

  it("keeps the free center still, and treats it as any square when it's off", () => {
    expect(drop(full(), { from: "square", index: 1 }, CENTER)).toBeNull();
    expect(drop(full(), { from: "square", index: CENTER }, 1)).toBeNull();
    expect(drop(full(), { from: "idea", index: 0 }, CENTER)).toBeNull();
    expect(drop(full(false), { from: "square", index: 1 }, CENTER)!.state.card.squares[1]).toBe("S12");
  });

  it("does nothing for a drop that changes nothing", () => {
    const state = full();
    state.card.squares[0] = "";
    expect(drop(state, { from: "square", index: 1 }, 1)).toBeNull();
    expect(drop(state, { from: "square", index: 0 }, "tray")).toBeNull();
    expect(drop(state, { from: "idea", index: 9 }, 1)).toBeNull();
    expect(drop(state, { from: "idea", index: 0 }, "tray")).toBeNull();
  });
});

describe("filling and shuffling", () => {
  it("fills only empty squares, in order", () => {
    const state = full();
    state.card.squares[2] = state.card.squares[9] = state.card.squares[24] = "";
    const { state: next, message } = fillEmpty(state);
    expect([2, 9, 24, CENTER].map((index) => next.card.squares[index])).toEqual(["I0", "I1", "", ""]);
    expect(next.ideas).toEqual([]);
    expect(message).toBe("Filled 2 squares. 1 still empty.");
    expect(() => fillEmpty(next)).toThrow("Add some ideas first.");
    expect(() => fillEmpty(full())).toThrow("There are no empty squares.");
  });

  it("shuffles text with its marks and never the free center", () => {
    const state = full();
    state.marks[0] = state.marks[1] = true;
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const next = shuffle(state, random);
    expect(next.card.squares).not.toEqual(state.card.squares);
    expect(next.card.squares[CENTER]).toBe("");
    expect(next.marks[CENTER]).toBe(true);
    expect(texts(next)).toEqual(texts(state));
  });

  it("adds ideas on top and keeps both center wordings", () => {
    expect(addIdeas(full(), ["a", "b"]).ideas).toEqual(["a", "b", "I0", "I1"]);
    const on = setFree(full(false), true);
    expect(on.marks[CENTER]).toBe(true);
    expect(setFree(on, false).card.squares[CENTER]).toBe("S12");
  });
});
