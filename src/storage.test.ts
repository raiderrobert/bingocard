import { describe, expect, it } from "vitest";
import live from "../tests/fixtures/live-format.json";
import { blankState } from "./card";
import { BingoStorage } from "./storage";

function memory(limit = Infinity): Storage {
  const items = new Map<string, string>();
  return {
    get length() { return items.size; },
    key: (index) => [...items.keys()][index] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > limit) throw new DOMException("full", "QuotaExceededError");
      items.set(key, value);
    },
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
  };
}
const titled = (title: string) => {
  const state = blankState();
  state.card.title = title;
  return state;
};

describe("BingoStorage", () => {
  it("keeps cards apart and remembers the last one used", () => {
    const store = new BingoStorage(memory());
    store.save("a", titled("A"));
    store.save("b", titled("B"));
    expect(store.list().map((card) => card.id).sort()).toEqual(["a", "b"]);
    expect(store.current()?.id).toBe("b");
    store.use("a");
    expect(store.current()?.state.card.title).toBe("A");
    store.remove("a");
    expect(store.current()?.id).toBe("b");
  });

  it("keeps a given date, and reports none for a card that never had one", () => {
    const raw = memory();
    const store = new BingoStorage(raw);
    store.save("a", titled("A"), 1234);
    raw.setItem("bingo-card:old", JSON.stringify({ ...titled("Old") }));
    expect(store.list().map(({ id, updated }) => [id, updated])).toEqual([["a", 1234], ["old", 0]]);
  });

  it("reads everything the first version saved, and matches it before and after saving again", () => {
    const raw = memory();
    for (const [key, value] of Object.entries(live.storage)) raw.setItem(key, value);
    const store = new BingoStorage(raw);
    expect(store.list().map(({ state, updated }) => [state.card.title, updated])).toEqual([["Rainy day bingo ☔", 1790000000000], ["Second card", 1780000000000]]);
    const current = store.current()!;
    expect(current.id).toBe("a1b2c3d4e5f60718");
    expect(store.holds(current.id, current.state)).toBe(true);
    store.save(current.id, current.state);
    expect(store.load(current.id)!.state).toEqual(current.state);
  });

  it("skips damaged entries", () => {
    const raw = memory();
    raw.setItem("bingo-card:bad", "{");
    raw.setItem("bingo-card:worse", '{"card":{}}');
    raw.setItem("bingo-current", '"bad"');
    raw.setItem("bingo-shared-marks", '[["x",[1]],7]');
    const store = new BingoStorage(raw);
    expect(store.list()).toEqual([]);
    expect(store.current()).toBeNull();
    expect(store.sharedMarks("x")).toBeNull();
  });

  it("keeps shared marks by link, dropping the oldest", () => {
    const store = new BingoStorage(memory());
    const marks = blankState().marks;
    for (let index = 0; index < 31; index += 1) store.saveSharedMarks(`#card=1.${index}`, marks);
    expect(store.sharedMarks("#card=1.30")).toEqual(marks);
    expect(store.sharedMarks("#card=1.0")).toBeNull();
    expect(store.list()).toEqual([]);
  });

  it("reports when nothing can be saved", () => {
    expect(new BingoStorage(null).save("a", titled("A"))).toBe(false);
    expect(new BingoStorage(memory(5)).save("a", titled("A"))).toBe(false);
    expect(new BingoStorage(null).list()).toEqual([]);
  });
});
