import { describe, expect, it, vi } from "vitest";
import { CENTER, visibleSquares } from "./card";
import { cardFromTool, PREFILL_SCHEMA, prefillTool } from "./prefill";

const items = (count: number) => Array.from({ length: count }, (_, index) => `Item ${index + 1}`);

describe("cardFromTool", () => {
  it("puts 24 squares around a free center", () => {
    const card = cardFromTool({ title: " Trip  bingo ", squares: items(24), free_center_text: "Snacks" });
    expect(card.title).toBe("Trip bingo");
    expect(card.free).toBe(true);
    expect(visibleSquares(card)).toEqual([...items(24).slice(0, 12), "Snacks", ...items(24).slice(12)]);
    expect(visibleSquares(cardFromTool({ title: "", squares: items(24) }))[CENTER]).toBe("Free space");
  });

  it("keeps the center's wording with 25 squares, free or not", () => {
    const plain = cardFromTool({ title: "T", squares: items(25) });
    expect(plain.free).toBe(false);
    expect(visibleSquares(plain)).toEqual(items(25));
    const free = cardFromTool({ title: "T", squares: items(25), free_center: true });
    expect(free.free).toBe(true);
    expect(visibleSquares(free)).toEqual(items(25));
  });

  it.each([
    [null, "Send an object"],
    [[], "Send an object"],
    [{ squares: items(24) }, "title must be a string."],
    [{ title: "T" }, "squares must be an array"],
    [{ title: "T", squares: items(23) }, "squares has 23 items"],
    [{ title: "T", squares: items(26) }, "squares has 26 items"],
    [{ title: "T", squares: [...items(23), 4] }, "squares[23] must be a string."],
    [{ title: "T", squares: new Array(24) }, "squares[0] must be a string."],
    [{ title: "T", squares: [...items(23), "x".repeat(121)] }, "squares[23] is 121 characters; the limit is 120."],
    [{ title: "x".repeat(81), squares: items(24) }, "title is 81 characters; the limit is 80."],
    [{ title: "T", squares: items(24), free_center: false }, "send 25 squares"],
    [{ title: "T", squares: items(24), free_center: "yes" }, "free_center must be true or false."],
    [{ title: "T", squares: items(25), free_center_text: "x" }, "squares[12]"],
    [{ title: "T", squares: items(24), marks: [] }, '"marks" isn\'t an option'],
  ])("rejects %j", (input, message) => {
    expect(() => cardFromTool(input)).toThrow(message);
    expect(() => cardFromTool(input)).toThrow(/^Nothing was changed\./);
  });
});

describe("prefillTool", () => {
  const context = { signal: new AbortController().signal };
  it("checks input before filling, and doesn't repeat the card's text", () => {
    const fill = vi.fn(() => true);
    const tool = prefillTool(fill);
    expect(tool).toMatchObject({ name: "prefill_bingo_card", inputSchema: PREFILL_SCHEMA });
    expect(JSON.parse(tool.execute({ title: "T", squares: [] }, context) as string)).toEqual({ ok: false, error: expect.stringContaining("squares has 0 items") });
    expect(fill).not.toHaveBeenCalled();
    const reply = tool.execute({ title: "Secret", squares: items(24) }, context) as string;
    expect(JSON.parse(reply)).toMatchObject({ ok: true, saved: true, free_center: true });
    expect(reply).not.toMatch(/Secret|Item/);
    expect(fill).toHaveBeenCalledOnce();
  });
});
