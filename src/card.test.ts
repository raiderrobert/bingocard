import { describe, expect, it } from "vitest";
import live from "../tests/fixtures/live-format.json";
import {
  blankCard, blankState, CENTER, clampText, cleanText, decodeShare, encodeShare, freshState, fitText, graphemes,
  hasOwnMarks, imageName, parseList, parseState, SQUARE_LIMIT, SQUARES, startingMarks, TITLE_LIMIT, wrapText,
  type BingoState,
} from "./card";
import { DEFAULT_COLORS } from "./colors";

const numbered = Array.from({ length: SQUARES }, (_, index) => `Square ${index + 1}`);
const sample = (): BingoState => {
  const card = { ...blankCard(), title: "Rainy day bingo", squares: [...numbered], free: false };
  return freshState(card);
};
const pack = (value: unknown, version = 1) =>
  `#card=${version}.` + Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

describe("share links", () => {
  it("round-trips a full card, Unicode and marks", () => {
    const state = sample();
    state.card.title = "Días de lluvia — 雨の日 🌧️";
    state.card.squares[0] = "👩‍👩‍👧‍👦 family \"quote\" <b>&amp;";
    state.card.squares[1] = "يوم ممطر";
    state.card.squares[24] = "e\u0301te\u0301".normalize("NFC");
    state.marks[0] = state.marks[24] = true;
    const hash = encodeShare(state, true);
    expect(hash).toMatch(/^#card=1\.[A-Za-z0-9_-]*[A-Za-z0-9]$/);
    expect(decodeShare(hash)).toEqual(state);
  });

  it("leaves marks out unless asked, and starts a free center marked", () => {
    const state = blankState();
    state.marks[3] = true;
    expect(decodeShare(encodeShare(state)).marks).toEqual(startingMarks(state.card));
    expect(hasOwnMarks(decodeShare(encodeShare(state)))).toBe(false);
    expect(decodeShare(encodeShare(state, true)).marks[3]).toBe(true);
  });

  it("never carries text the sender can't see", () => {
    const state = sample();
    state.card.squares[CENTER] = "hidden center";
    state.card.free = true;
    expect(JSON.stringify(decodeShare(encodeShare(state)))).not.toContain("hidden center");
    state.card.free = false;
    state.card.freeText = "hidden wording";
    expect(JSON.stringify(decodeShare(encodeShare(state)))).not.toContain("hidden wording");
  });

  it("fits a card with every field at its limit", () => {
    const state = sample();
    state.card.title = "😀".repeat(TITLE_LIMIT);
    state.card.squares = numbered.map(() => "😀".repeat(SQUARE_LIMIT));
    expect(decodeShare(encodeShare(state, true))).toEqual(state);
  });

  const good = ["Title", 0, numbered];
  it.each([
    ["nothing", "#card="],
    ["another version", encodeShare(sample()).replace("1.", "3.")],
    ["a cut off link", encodeShare(sample()).slice(0, -5)],
    ["characters outside the alphabet", "#card=1.<script>"],
    ["percent escapes", "#card=1.%5B%5D"],
    ["invalid UTF-8", "#card=1." + Buffer.from([0xff, 0xfe]).toString("base64url")],
    ["an oversized payload", "#card=1." + "A".repeat(30_000)],
    ["an object", pack({ title: "x" })],
    ["null", pack(null)],
    ["too few squares", pack(["Title", 0, numbered.slice(1)])],
    ["too many squares", pack(["Title", 0, [...numbered, "x"]])],
    ["a square that isn't text", pack(["Title", 0, [...numbered.slice(1), { toString: "x" }]])],
    ["a long title", pack(["x".repeat(TITLE_LIMIT + 1), 0, numbered])],
    ["a long square", pack(["Title", 0, ["x".repeat(SQUARE_LIMIT + 1), ...numbered.slice(1)]])],
    ["a bad free flag", pack(["Title", true, numbered])],
    ["negative marks", pack([...good, -1])],
    ["too many marks", pack([...good, 2 ** 25])],
    ["fractional marks", pack([...good, 1.5])],
    ["extra fields", pack([...good, 1, "x"])],
  ])("rejects %s", (_, hash) => {
    expect(() => decodeShare(hash)).toThrow(/incomplete or damaged/);
  });

  it("opens links made by the first version, and still makes them for cards with its look", () => {
    const free = decodeShare(live.links.free);
    expect(free.card).toMatchObject({ title: "Rainy day bingo ☔", free: true, freeText: "Tea break", header: false, font: "", colors: DEFAULT_COLORS });
    expect(free.card.squares.slice(0, 5)).toEqual(["Saved 1", "Saved 2", "Saved 3", "雨 “quoted” <b>", "Saved 5"]);
    expect(free.marks).toEqual(startingMarks(free.card));
    const marked = decodeShare(live.links.freeWithMarks);
    expect(marked.marks.flatMap((on, index) => (on ? [index] : []))).toEqual([0, 7, 12, 24]);
    expect(encodeShare(free)).toBe(live.links.free);
    expect(encodeShare(marked, true)).toBe(live.links.freeWithMarks);
    expect(encodeShare(decodeShare(live.links.plainWithMarks), true)).toBe(live.links.plainWithMarks);
  });

  it("carries colors, font and header, but never ideas", () => {
    const state = sample();
    state.ideas = ["private idea"];
    state.card.colors = { background: "#010203", text: "#fefdfc", marked: "#abcdef" };
    state.card.font = "Noto Sans JP";
    state.card.header = true;
    state.marks[4] = true;
    const hash = encodeShare(state, true);
    expect(hash).toMatch(/^#card=2\./);
    expect(decodeShare(hash)).toEqual({ ...state, ideas: [] });
    expect(decodeShare(encodeShare(state)).marks).toEqual(startingMarks(state.card));
    expect(Buffer.from(hash.slice(8), "base64url").toString()).not.toContain("private");
  });

  const look = ["Title", 0, numbered, 0, ["f4efe5", "1e1b17", "2e5b4c"], ""];
  const withLook = (at: number, value: unknown) => look.map((part, index) => (index === at ? value : part));
  it.each([
    ["no look", good],
    ["a bad header", withLook(3, 2)],
    ["two colors", withLook(4, ["f4efe5", "1e1b17"])],
    ["a color name", withLook(4, ["red", "1e1b17", "2e5b4c"])],
    ["a short color", withLook(4, ["fff", "1e1b17", "2e5b4c"])],
    ["a color with more after it", withLook(4, ["f4efe5;x:url(//a)", "1e1b17", "2e5b4c"])],
    ["a color that isn't text", withLook(4, [123456, "1e1b17", "2e5b4c"])],
    ["a font with a quote", withLook(5, 'A";}body{')],
    ["a font with an address", withLook(5, "Inter&text=secret")],
    ["a font that isn't text", withLook(5, null)],
    ["extra fields", [...look, 0, 0]],
    ["bad marks", [...look, -1]],
  ])("rejects a version 2 link with %s", (_, value) => {
    expect(() => decodeShare(pack(look, 2))).not.toThrow();
    expect(() => decodeShare(pack(value, 2))).toThrow(/incomplete or damaged/);
  });

  it("strips control and bidi override characters from a link", () => {
    const squares = [...numbered];
    squares[0] = "a\u202Eb\u0000c\nd";
    expect(decodeShare(pack(["T\u2066itle", 0, squares])).card).toMatchObject({ title: "Title", squares: expect.arrayContaining(["abc d"]) });
  });
});

describe("text", () => {
  it("cleans to one line without splitting joined emoji", () => {
    expect(cleanText("  one\n\ttwo  three\ud800 ")).toBe("one two three");
    expect(cleanText("👩‍👩‍👧‍👦")).toBe("👩‍👩‍👧‍👦");
  });

  it("cuts between visible characters", () => {
    expect(clampText("ab👩‍👩‍👧‍👦", 5)).toBe("ab");
    expect(clampText("abcdef", 3)).toBe("abc");
  });

  it("names the image after the title", () => {
    expect(imageName("Rainy day / bingo!")).toBe("rainy-day-bingo.png");
    expect(imageName("雨の日")).toBe("雨の日.png");
    expect(imageName("🌧️")).toMatch(/\.png$/);
    expect(imageName("")).toBe("bingo-card.png");
  });
});

describe("pasted lists", () => {
  it("skips blank lines and removes bullets or full numbering", () => {
    expect(parseList("- one\r\n\r\n• two\n* three", 24)).toEqual(["one", "two", "three"]);
    expect(parseList("1. one\n2) two", 24)).toEqual(["one", "two"]);
    expect(parseList("3. only some\nare numbered", 24)).toEqual(["3. only some", "are numbered"]);
  });

  it("explains what to fix", () => {
    expect(() => parseList(" \n ", 24)).toThrow("Paste at least one line first.");
    expect(() => parseList(numbered.join("\n"), 24)).toThrow("25 lines and there is room for 24. Remove 1");
    expect(() => parseList(`ok\n${"x".repeat(130)}`, 24)).toThrow("Item 2 is 130 characters");
  });
});

describe("saved cards", () => {
  it("accepts its own output and rejects anything else", () => {
    expect(parseState(JSON.parse(JSON.stringify(sample())))).toEqual(sample());
    for (const bad of [null, 1, {}, { card: null }, { ...sample(), marks: [] }, { ...sample(), card: { ...sample().card, squares: ["x"] } }]) {
      expect(parseState(bad)).toBeNull();
    }
  });

  it("opens a card saved by the first version unchanged", () => {
    const stored = JSON.parse(live.storage["bingo-card:a1b2c3d4e5f60718"]);
    const state = parseState(stored)!;
    expect(state.card).toMatchObject(stored.card);
    expect(state.marks).toEqual(stored.marks);
    expect(state).toMatchObject({ ideas: [], card: { header: false, font: "", colors: DEFAULT_COLORS } });
  });

  it("keeps the text when a setting is damaged", () => {
    const state = parseState({
      ...sample(),
      card: { ...sample().card, header: "yes", font: "x\"; y", colors: { background: "red", text: "#ABCDEF", marked: 7 } },
      ideas: ["ok", 5, "", "x".repeat(200)],
    })!;
    expect(state.card).toEqual({ ...sample().card, colors: { ...DEFAULT_COLORS, text: "#abcdef" } });
    expect(state.ideas).toEqual(["ok", "x".repeat(SQUARE_LIMIT)]);
    expect(parseState({ ...sample(), ideas: "x", card: { ...sample().card, colors: null } })).toEqual(sample());
  });
});

describe("text fitting", () => {
  /** Every character is half as wide as it is tall. */
  const measure = (text: string, size: number) => graphemes(text).length * size * 0.5;
  const box = { width: 100, height: 100, max: 40, min: 10, lineHeight: 1.2, wordMin: 7, brokenMax: 10 };

  it("keeps words whole and every line inside the box", () => {
    const text = "Someone says they will be five minutes";
    const { size, lines } = fitText(text, box, measure);
    expect(lines.join(" ")).toBe(text);
    expect(lines.length * size * 1.2).toBeLessThanOrEqual(100);
    for (const line of lines) expect(measure(line, size)).toBeLessThanOrEqual(100);
  });

  it("shrinks before it splits a word, past the usual smallest size if that saves it", () => {
    expect(fitText("Tea", box, measure).size).toBe(40);
    expect(fitText("Shakespeare retires", box, measure)).toMatchObject({ size: 18, broken: false });
    expect(fitText("x".repeat(25), box, measure)).toMatchObject({ size: 8, broken: false });
  });

  it("splits a word that can't fit, and loses nothing", () => {
    const word = "x".repeat(60);
    const fit = fitText(word, box, measure);
    expect(fit).toMatchObject({ size: 10, broken: true });
    expect(fit.lines.join("")).toBe(word);
  });

  it("wraps after dashes and between CJK characters without calling it a split", () => {
    expect(wrapText("mother-in-law", 100, 20, measure)).toEqual({ lines: ["mother-in-", "law"], broken: false });
    expect(wrapText("at -5", 30, 20, measure)).toEqual({ lines: ["at", "-5"], broken: false });
    const rain = wrapText("雨".repeat(30), 100, 20, measure);
    expect(rain).toEqual({ lines: ["雨".repeat(10), "雨".repeat(10), "雨".repeat(10)], broken: false });
    expect(wrapText("雨。雨", 20, 20, measure).lines).toEqual(["雨。", "雨"]);
  });
});
