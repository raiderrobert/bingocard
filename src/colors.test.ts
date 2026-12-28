import { describe, expect, it } from "vitest";
import { cardInks, COLOR_SETS, colorWarning, contrast, DEFAULT_COLORS, parseHex, readableOn } from "./colors";

describe("colors", () => {
  it("keeps the original look by default", () => {
    expect(COLOR_SETS[0].colors).toEqual(DEFAULT_COLORS);
    expect(cardInks(DEFAULT_COLORS)).toEqual({
      page: "#f4efe5", square: "#fbf8f2", squareHover: "#dbe3d6", text: "#1e1b17", muted: "#5c554b",
      marked: "#2e5b4c", markedHover: "#22463a", onMarked: "#f4efe5", ring: "#a63e27",
    });
  });

  it.each(COLOR_SETS.map((set) => [set.name, set.colors] as const))("%s is readable everywhere", (_, colors) => {
    const inks = cardInks(colors);
    for (const fill of [inks.page, inks.square, inks.squareHover]) expect(contrast(inks.text, fill)).toBeGreaterThanOrEqual(4.5);
    for (const fill of [inks.marked, inks.markedHover]) expect(contrast(inks.onMarked, fill)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(inks.muted, inks.page)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(inks.ring, inks.square)).toBeGreaterThanOrEqual(3);
    expect(contrast(inks.marked, inks.square)).toBeGreaterThanOrEqual(1.5);
    expect(colorWarning(colors)).toBe("");
  });

  it("finds readable text and a visible ring for any color", () => {
    for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) {
      const fill = `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
      expect(contrast(readableOn(fill), fill)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(cardInks({ ...DEFAULT_COLORS, background: fill }).ring, fill)).toBeGreaterThanOrEqual(3);
      expect(Math.max(contrast("#1e1b17", fill), contrast("#f4efe5", fill))).toBeGreaterThanOrEqual(3);
    }
  });

  it("warns about pairs that are hard to read", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21);
    expect(colorWarning({ ...DEFAULT_COLORS, text: "#cfc6b5" })).toContain("hard to read");
    expect(colorWarning({ ...DEFAULT_COLORS, marked: "#f4efe5" })).toContain("almost the same");
  });

  it("accepts only six-digit hex", () => {
    expect(parseHex("#ABCDEF")).toBe("#abcdef");
    for (const bad of ["abcdef", "#abc", "#abcdeg", "#abcdef ", "#abcdef\n", "red", "url(x)", 5, null, ["#abcdef"]]) expect(parseHex(bad)).toBeNull();
  });
});
