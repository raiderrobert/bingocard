/** Card colors: the three a person can pick, and everything drawn from them. No DOM. */

export interface CardColors {
  background: string;
  text: string;
  marked: string;
}

export type ColorPart = keyof CardColors;

const PAPER = "#f4efe5";
const INK = "#1e1b17";
const GREEN = "#2e5b4c";
const RUST = "#a63e27";

export const DEFAULT_COLORS: Readonly<CardColors> = { background: PAPER, text: INK, marked: GREEN };

/** Sets that look good together. The first is the original look. */
export const COLOR_SETS: readonly { name: string; colors: Readonly<CardColors> }[] = [
  { name: "Paper and green", colors: DEFAULT_COLORS },
  { name: "Rust", colors: { background: "#f8ece2", text: "#3b1a12", marked: RUST } },
  { name: "Tan", colors: { background: "#e4d9c2", text: "#2f2417", marked: "#6b4a24" } },
  { name: "Mustard", colors: { background: "#f8edcf", text: "#33280f", marked: "#d09a2a" } },
  { name: "Harbor", colors: { background: "#e6edf0", text: "#17293a", marked: "#2c587a" } },
  { name: "Plum", colors: { background: "#f3eaec", text: "#311825", marked: "#7b3454" } },
  { name: "Forest", colors: { background: "#1f3a31", text: PAPER, marked: "#dfbd6a" } },
  { name: "Night", colors: { background: INK, text: PAPER, marked: "#df7f5b" } },
];

/** Below this, small text is hard to read (WCAG AA). */
const READABLE = 4.5;
/** Below this, a ring or shape is hard to see (WCAG AA). */
const VISIBLE = 3;

/** A plain six-digit color in lower case, or null for anything else. */
export function parseHex(value: unknown): string | null {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
}

export function sameColors(a: CardColors, b: CardColors): boolean {
  return a.background === b.background && a.text === b.text && a.marked === b.marked;
}

export function hasDefaultColors(colors: CardColors): boolean {
  return sameColors(colors, DEFAULT_COLORS);
}

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((part) => {
    const value = part / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

const clearest = (on: string, choices: string[]) => choices.reduce((best, next) => (contrast(next, on) > contrast(best, on) ? next : best));

/** Paper or ink, whichever reads better, and white or black on the few colors where neither does. */
export function readableOn(fill: string): string {
  const color = clearest(fill, [PAPER, INK]);
  return contrast(color, fill) >= READABLE ? color : clearest(fill, ["#ffffff", "#000000"]);
}

function mix(from: string, to: string, amount: number): string {
  const target = channels(to);
  return `#${channels(from).map((part, index) => Math.round(part + (target[index] - part) * amount).toString(16).padStart(2, "0")).join("")}`;
}

/** Every color the card is drawn with. */
export interface CardInks {
  /** Around the squares and behind the title. */
  page: string;
  square: string;
  squareHover: string;
  text: string;
  /** The title's placeholder. */
  muted: string;
  marked: string;
  markedHover: string;
  onMarked: string;
  /** Outlines the chosen square. */
  ring: string;
}

export function cardInks({ background, text, marked }: CardColors): CardInks {
  const original = background === DEFAULT_COLORS.background;
  const square = original ? "#fbf8f2" : background;
  const onMarked = readableOn(marked);
  return {
    page: background,
    square,
    squareHover: original ? "#dbe3d6" : mix(background, text, 0.1),
    text,
    muted: original && text === DEFAULT_COLORS.text ? "#5c554b" : text,
    marked,
    markedHover: marked === DEFAULT_COLORS.marked ? "#22463a" : mix(marked, luminance(onMarked) > luminance(marked) ? "#000000" : "#ffffff", 0.15),
    onMarked,
    ring: contrast(RUST, square) >= VISIBLE ? RUST : readableOn(square),
  };
}

/** A plain warning about colors that are hard to read together, or an empty string. */
export function colorWarning(colors: CardColors): string {
  const { square, page, text, marked } = cardInks(colors);
  if (Math.min(contrast(text, square), contrast(text, page)) < READABLE) {
    return "This text is hard to read on this background. Try a lighter or darker color for one of them.";
  }
  const from = channels(square);
  if (Math.hypot(...channels(marked).map((part, index) => part - from[index])) < 40) return "Marked squares look almost the same as the others.";
  return "";
}
