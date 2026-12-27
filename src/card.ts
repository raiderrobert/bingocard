/** Bingo card rules: the card itself, the share link format and text fitting. No DOM. */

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
}

export interface BingoState {
  card: BingoCard;
  marks: boolean[];
}

export class BingoError extends Error {}

export function blankCard(): BingoCard {
  return { title: "", squares: Array<string>(SQUARES).fill(""), free: true, freeText: DEFAULT_FREE_TEXT };
}

/** A free center starts marked. */
export function startingMarks(card: BingoCard): boolean[] {
  return Array.from({ length: SQUARES }, (_, index) => card.free && index === CENTER);
}

export function blankState(): BingoState {
  const card = blankCard();
  return { card, marks: startingMarks(card) };
}

export function isBlank({ card }: BingoState): boolean {
  return !card.title && card.squares.every((text) => !text) && card.freeText === DEFAULT_FREE_TEXT;
}

export function visibleSquares(card: BingoCard): string[] {
  return card.squares.map((text, index) => (card.free && index === CENTER ? card.freeText : text));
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

/** One square per line. Blank lines are skipped, and list bullets or a full set of numbers are removed. */
export function parseList(source: string, limit: number): string[] {
  let lines = source.split(/\r\n|[\n\r\u2028\u2029]/).map(cleanText).filter(Boolean);
  if (lines.length === 0) throw new BingoError("Paste at least one line first.");
  if (lines.every((line) => /^\d+[.)]\s+\S/.test(line))) lines = lines.map((line) => line.replace(/^\d+[.)]\s+/, ""));
  else lines = lines.map((line) => line.replace(/^[-*•]\s+(?=\S)/, ""));
  if (lines.length > limit) {
    throw new BingoError(`That list has ${lines.length} lines and this card holds ${limit}. Remove ${lines.length - limit} and try again.`);
  }
  const long = lines.findIndex((line) => codePoints(line) > SQUARE_LIMIT);
  if (long >= 0) {
    throw new BingoError(`Item ${long + 1} is ${codePoints(lines[long])} characters. Shorten it to ${SQUARE_LIMIT} or fewer and try again.`);
  }
  return lines;
}

/** Fills the card from the top left, skipping a free center. Squares past the end of the list go blank. */
export function fillCard(card: BingoCard, items: string[]): BingoCard {
  const queue = [...items];
  const squares = card.squares.map((text, index) => (card.free && index === CENTER ? text : (queue.shift() ?? "")));
  return { ...card, squares };
}

// --- Share links -----------------------------------------------------------
// #card=1.<base64url of UTF-8 JSON [title, free 0|1, 25 squares, marks bitmask?]>
// The fragment is never sent to a server. Everything read from it is untrusted.

const PREFIX = "#card=";
const VERSION = "1.";
/** Room for every field at its limit in four-byte characters. */
const MAX_PAYLOAD = 24_000;

export function isShareHash(hash: string): boolean {
  return hash.startsWith(PREFIX);
}

export function encodeShare(state: BingoState, includeMarks = false): string {
  const { card, marks } = state;
  const data: unknown[] = [
    cleanText(card.title),
    card.free ? 1 : 0,
    visibleSquares(card).map(cleanText),
  ];
  if (includeMarks) data.push(marks.reduce((bits, marked, index) => (marked ? bits | (1 << index) : bits), 0));
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return PREFIX + VERSION + btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeShare(hash: string): BingoState {
  const damaged = () => new BingoError("This share link is incomplete or damaged, so the card can't be opened. Ask for the link again.");
  if (!isShareHash(hash)) throw damaged();
  const body = hash.slice(PREFIX.length);
  if (!body.startsWith(VERSION) || body.length > MAX_PAYLOAD) throw damaged();
  const encoded = body.slice(VERSION.length);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) throw damaged();

  let data: unknown;
  try {
    const binary = atob(encoded.replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw damaged();
  }

  if (!Array.isArray(data) || data.length < 3 || data.length > 4) throw damaged();
  const [title, free, squares, bits] = data as unknown[];
  if (!isField(title, TITLE_LIMIT) || (free !== 0 && free !== 1)) throw damaged();
  if (!isFieldList(squares)) throw damaged();
  if (data.length === 4 && !(Number.isInteger(bits) && (bits as number) >= 0 && (bits as number) < 2 ** SQUARES)) throw damaged();

  const texts = squares.map((text) => fieldText(text, SQUARE_LIMIT));
  const card: BingoCard = {
    title: fieldText(title, TITLE_LIMIT),
    free: free === 1,
    freeText: free === 1 ? texts[CENTER] : DEFAULT_FREE_TEXT,
    squares: free === 1 ? texts.map((text, index) => (index === CENTER ? "" : text)) : texts,
  };
  const marks = data.length === 4
    ? texts.map((_, index) => ((bits as number) & (1 << index)) !== 0)
    : startingMarks(card);
  return { card, marks };
}

function isField(value: unknown, limit: number): value is string {
  return typeof value === "string" && codePoints(value) <= limit;
}

function isFieldList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length === SQUARES && value.every((text) => isField(text, SQUARE_LIMIT));
}

/** Checks a card read back from local storage, which other code or an older version may have written. */
export function parseState(value: unknown): BingoState | null {
  if (typeof value !== "object" || value === null) return null;
  const { card, marks } = value as { card?: Partial<BingoCard>; marks?: unknown };
  if (typeof card !== "object" || card === null) return null;
  if (!isField(card.title, TITLE_LIMIT) || !isField(card.freeText, SQUARE_LIMIT)) return null;
  if (typeof card.free !== "boolean" || !isFieldList(card.squares) || !isMarks(marks)) return null;
  return {
    card: { title: card.title, squares: [...card.squares], free: card.free, freeText: card.freeText },
    marks: [...marks],
  };
}

export function isMarks(value: unknown): value is boolean[] {
  return Array.isArray(value) && value.length === SQUARES && value.every((mark) => typeof mark === "boolean");
}

// --- Text fitting ----------------------------------------------------------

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
