/** Bingo card rules: the card itself, the share link format and text fitting. No DOM. */
import { DEFAULT_COLORS, hasDefaultColors, parseHex, type CardColors } from "./colors";
import { isFontName } from "./fonts";

export const SIZE = 5;
export const SQUARES = SIZE * SIZE;
export const CENTER = 12;
export const TITLE_LIMIT = 80;
export const SQUARE_LIMIT = 120;
export const DEFAULT_FREE_TEXT = "Free space";

export interface BingoCard {
  title: string;
  /** Always 25 entries. Entry 12 is kept, but not shown or shared, while the center is free. */
  squares: string[];
  free: boolean;
  freeText: string;
  /** Whether to show BINGO above the columns. */
  header: boolean;
  colors: CardColors;
  /** A Google font family, or an empty string for the site's own fonts. */
  font: string;
}

export interface BingoState {
  card: BingoCard;
  marks: boolean[];
  /** Text waiting in the tray, newest first. It stays in this browser. */
  ideas: string[];
}

export class BingoError extends Error {}

export function blankCard(): BingoCard {
  return {
    title: "", squares: Array<string>(SQUARES).fill(""), free: true, freeText: DEFAULT_FREE_TEXT,
    header: false, colors: { ...DEFAULT_COLORS }, font: "",
  };
}

/** Whether a card has the look every card had before there was a choice. */
export function hasOriginalLook(card: BingoCard): boolean {
  return !card.header && !card.font && hasDefaultColors(card.colors);
}

/** A free center starts marked. */
export function startingMarks(card: BingoCard): boolean[] {
  return Array.from({ length: SQUARES }, (_, index) => card.free && index === CENTER);
}

export function blankState(): BingoState {
  const card = blankCard();
  return freshState(card);
}

/** A card nobody has marked, with an empty tray. */
export function freshState(card: BingoCard): BingoState {
  return { card, marks: startingMarks(card), ideas: [] };
}

/** Whether there is nothing here anyone would miss. */
export function isBlank({ card, ideas }: BingoState): boolean {
  return !card.title && card.squares.every((text) => !text) && card.freeText === DEFAULT_FREE_TEXT && ideas.length === 0
    && hasOriginalLook(card);
}

export function squareText(card: BingoCard, index: number): string {
  return card.free && index === CENTER ? card.freeText : card.squares[index];
}

export function visibleSquares(card: BingoCard): string[] {
  return card.squares.map((_, index) => squareText(card, index));
}

export function hasOwnMarks(state: BingoState): boolean {
  const start = startingMarks(state.card);
  return state.marks.some((marked, index) => marked !== start[index]);
}

/** Splits into what a reader sees as characters, so an emoji or accent is never cut in half. */
export function graphemes(text: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

const codePoints = (text: string) => Array.from(text).length;

/**
 * Plain single-line text. Drops control characters, lone surrogates and the bidi
 * overrides that could make a shared card read differently from what it says.
 */
export function cleanText(text: string): string {
  return text
    .replace(/[\t\n\v\f\r\u0085\u2028\u2029]+/g, " ")
    .replace(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069\ufeff]/gu, "")
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .trim();
}

/** Limits count code points, and cut only between visible characters. */
export function clampText(text: string, limit: number): string {
  if (codePoints(text) <= limit) return text;
  let used = 0;
  let out = "";
  for (const part of graphemes(text)) {
    used += codePoints(part);
    if (used > limit) break;
    out += part;
  }
  return out;
}

/** What gets stored for a field: clean, and within its limit. */
export function fieldText(text: string, limit: number): string {
  return clampText(cleanText(text), limit).trim();
}

export function isTooLong(text: string, limit: number): boolean {
  return codePoints(cleanText(text)) > limit;
}

/** One idea per line. Blank lines are skipped, and list bullets or a full set of numbers are removed. */
export function parseList(source: string, room: number): string[] {
  let lines = source.split(/\r\n|[\n\r\u2028\u2029]/).map(cleanText).filter(Boolean);
  if (lines.length === 0) throw new BingoError("Paste at least one line first.");
  if (lines.every((line) => /^\d+[.)]\s+\S/.test(line))) lines = lines.map((line) => line.replace(/^\d+[.)]\s+/, ""));
  else lines = lines.map((line) => line.replace(/^[-*•]\s+(?=\S)/, ""));
  if (lines.length > room) {
    throw new BingoError(`That list has ${lines.length} lines and there is room for ${room}. Remove ${lines.length - room} and try again.`);
  }
  const long = lines.findIndex((line) => codePoints(line) > SQUARE_LIMIT);
  if (long >= 0) {
    throw new BingoError(`Item ${long + 1} is ${codePoints(lines[long])} characters. Shorten it to ${SQUARE_LIMIT} or fewer and try again.`);
  }
  return lines;
}

const PREFIX = "#card=";
/** Room for every field at its limit in four-byte characters. */
const MAX_PAYLOAD = 24_000;

export function isShareHash(hash: string): boolean {
  return hash.startsWith(PREFIX);
}

/**
 * The card as a URL fragment, which browsers never send to a server.
 *
 * Version 1 is a card with the original look: `[title, free 0|1, 25 squares, marks?]`.
 * Version 2 adds the look: `[title, free 0|1, 25 squares, header 0|1, [background, text, marked], font, marks?]`.
 * Both are base64url of UTF-8 JSON. Marks are a bitmask over the squares in reading order.
 * Only what the card shows goes in, so never the ideas.
 */
export function encodeShare({ card, marks }: BingoState, includeMarks = false): string {
  const data: unknown[] = [cleanText(card.title), card.free ? 1 : 0, visibleSquares(card).map(cleanText)];
  const original = hasOriginalLook(card);
  if (!original) {
    const { background, text, marked } = card.colors;
    data.push(card.header ? 1 : 0, [background, text, marked].map((color) => color.slice(1)), card.font);
  }
  if (includeMarks) data.push(marks.reduce((bits, marked, index) => (marked ? bits | (1 << index) : bits), 0));
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `${PREFIX}${original ? 1 : 2}.${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

/** Reads a link's fragment. Everything in it is untrusted, so anything unexpected is refused. */
export function decodeShare(hash: string): BingoState {
  const damaged = () => new BingoError("This share link is incomplete or damaged, so the card can't be opened. Ask for the link again.");
  const [, version, encoded] = /^#card=([12])\.([A-Za-z0-9_-]+)$/.exec(hash) ?? [];
  if (!encoded || encoded.length > MAX_PAYLOAD) throw damaged();

  let data: unknown;
  try {
    const binary = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw damaged();
  }

  const looks = version === "2" ? 3 : 0;
  if (!Array.isArray(data) || data.length < 3 + looks || data.length > 4 + looks) throw damaged();
  const [title, free, squares] = data as unknown[];
  const [header, inks, font] = looks ? data.slice(3, 6) : [0, Object.values(DEFAULT_COLORS).map((color) => color.slice(1)), ""];
  if (!isField(title, TITLE_LIMIT) || !isFieldList(squares)) throw damaged();
  if ((free !== 0 && free !== 1) || (header !== 0 && header !== 1) || (font !== "" && !isFontName(font))) throw damaged();
  if (!Array.isArray(inks) || inks.length !== 3) throw damaged();
  const [background, text, marked] = inks.map((ink) => parseHex(typeof ink === "string" ? `#${ink}` : null));
  if (!background || !text || !marked) throw damaged();
  const bits: unknown = data[3 + looks];
  const hasMarks = data.length === 4 + looks;
  if (hasMarks && !(Number.isInteger(bits) && (bits as number) >= 0 && (bits as number) < 2 ** SQUARES)) throw damaged();

  const texts = squares.map((value) => fieldText(value, SQUARE_LIMIT));
  const card: BingoCard = {
    title: fieldText(title, TITLE_LIMIT),
    free: free === 1,
    freeText: free === 1 ? texts[CENTER] : DEFAULT_FREE_TEXT,
    squares: free === 1 ? texts.map((value, index) => (index === CENTER ? "" : value)) : texts,
    header: header === 1,
    colors: { background, text, marked },
    font,
  };
  const marks = hasMarks ? texts.map((_, index) => ((bits as number) & (1 << index)) !== 0) : startingMarks(card);
  return { card, marks, ideas: [] };
}

function isField(value: unknown, limit: number): value is string {
  return typeof value === "string" && codePoints(value) <= limit;
}

function isFieldList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length === SQUARES && value.every((text) => isField(text, SQUARE_LIMIT));
}

/**
 * Checks a card read back from local storage, which other code or an older version may have written.
 * Cards saved before colors, fonts, headers and ideas existed have none of those fields.
 * They get the original look, and one bad setting never costs anyone the card's text.
 */
export function parseState(value: unknown): BingoState | null {
  if (typeof value !== "object" || value === null) return null;
  const { card, marks, ideas } = value as { card?: Partial<BingoCard>; marks?: unknown; ideas?: unknown };
  if (typeof card !== "object" || card === null) return null;
  if (!isField(card.title, TITLE_LIMIT) || !isField(card.freeText, SQUARE_LIMIT)) return null;
  if (typeof card.free !== "boolean" || !isFieldList(card.squares) || !isMarks(marks)) return null;
  const colors: Partial<Record<keyof CardColors, unknown>> = typeof card.colors === "object" && card.colors !== null ? card.colors : {};
  return {
    card: {
      title: card.title,
      squares: [...card.squares],
      free: card.free,
      freeText: card.freeText,
      header: card.header === true,
      colors: {
        background: parseHex(colors.background) ?? DEFAULT_COLORS.background,
        text: parseHex(colors.text) ?? DEFAULT_COLORS.text,
        marked: parseHex(colors.marked) ?? DEFAULT_COLORS.marked,
      },
      font: isFontName(card.font) ? card.font : "",
    },
    marks: [...marks],
    ideas: Array.isArray(ideas)
      ? ideas.filter((idea): idea is string => typeof idea === "string").map((idea) => fieldText(idea, SQUARE_LIMIT)).filter(Boolean)
      : [],
  };
}

export function isMarks(value: unknown): value is boolean[] {
  return Array.isArray(value) && value.length === SQUARES && value.every((mark) => typeof mark === "boolean");
}

export type Measure = (text: string, size: number) => number;

const DASH = "\\-\u2010\u2013\u2014";
const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}";
/** A CJK character with its punctuation, or a run of anything else up to and including a dash. */
const UNBROKEN = new RegExp(`[\\p{Ps}\\p{Pi}]*[${CJK}][\\p{M}\\p{Pe}\\p{Pf}\\p{Po}ー]*|[${DASH}]*[^${CJK}${DASH}]+[${DASH}]*|[${DASH}]+`, "gu");

/**
 * Wraps where text normally may: at spaces, after a dash and between CJK characters.
 * Breaks inside a word, and says so, only when the word alone is wider than the line.
 */
export function wrapText(text: string, width: number, size: number, measure: Measure): { lines: string[]; broken: boolean } {
  const lines: string[] = [];
  let broken = false;
  let line = "";
  for (const word of text.split(" ").filter(Boolean)) {
    (word.match(UNBROKEN) ?? [word]).forEach((part, index) => {
      const joined = line + (line && index === 0 ? " " : "") + part;
      if (measure(joined, size) <= width) {
        line = joined;
        return;
      }
      if (line) lines.push(line);
      line = part;
      if (measure(part, size) <= width) return;
      broken = true;
      line = "";
      for (const character of graphemes(part)) {
        if (line && measure(line + character, size) > width) {
          lines.push(line);
          line = character;
        } else line += character;
      }
    });
  }
  if (line) lines.push(line);
  return { lines, broken };
}

export interface FitOptions {
  width: number;
  height: number;
  max: number;
  /** The smallest size used to fit the height. Text that still doesn't fit runs taller. */
  min: number;
  lineHeight: number;
  /** The smallest size used to keep a long word whole. */
  wordMin: number;
  /** The largest size for text with a word that can't be kept whole. */
  brokenMax: number;
  maxLines?: number;
}

export interface Fit {
  size: number;
  lines: string[];
  /** Whether a word had to be split. */
  broken: boolean;
}

/** The largest size, in whole steps, that fits the box with every word whole. Splits a word only as a last resort. */
export function fitText(text: string, options: FitOptions, measure: Measure): Fit {
  const { width, height, max, min, lineHeight, wordMin, brokenMax, maxLines = Infinity } = options;
  const at = (size: number): Fit => ({ size, ...wrapText(text, width, size, measure) });
  const fits = ({ size, lines }: Fit) => lines.length <= maxLines && lines.length * size * lineHeight <= height;
  for (let size = max; size >= min; size -= 1) {
    const fit = at(size);
    if (!fit.broken && fits(fit)) return fit;
  }
  for (let size = min; size >= wordMin; size -= 1) {
    const fit = at(size);
    if (!fit.broken) return fit;
  }
  for (let size = brokenMax; size > min; size -= 1) {
    const fit = at(size);
    if (fits(fit)) return fit;
  }
  return at(min);
}

export function imageName(title: string): string {
  const slug = clampText(title, 60).toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, "-").replace(/^-+|-+$/g, "");
  return `${slug || "bingo-card"}.png`;
}
