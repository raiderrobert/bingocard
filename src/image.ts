/** Draws a card as a standalone image in its own colors. */
import { fitText, SIZE, visibleSquares, type BingoState, type Measure } from "./card";
import { cardInks } from "./colors";
import { withinPatience, type CardFont } from "./fonts";
import { layoutImage, type ImageSize } from "./image-layout";

const LINE = 1.16;
const TITLE_LINE = 1.08;

const RTL = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const directionOf = (text: string): CanvasDirection => (RTL.test(text.match(/\p{L}/u)?.[0] ?? "") ? "rtl" : "ltr");

/**
 * `font` is the loaded Google font the card is shown in, or null for the site's own.
 * Text is the same size on a square whether it is marked or not, and moves up to make room for a check.
 * Fonts are loaded first because canvas text doesn't wait for them, and each file covers only part of Unicode.
 * If the card's font can't all be loaded in time, the whole image uses the site's own.
 * The site's fonts may fail quietly, because some of them are only stand-ins a computer might have.
 */
export async function drawCard({ card, marks }: BingoState, size: ImageSize, font: CardFont | null): Promise<{ canvas: HTMLCanvasElement; fellBack: boolean }> {
  const inks = cardInks(card.colors);
  const styles = getComputedStyle(document.documentElement);
  let used = font;
  const family = (own: string) => (px: number) =>
    `${used?.weight ?? 600} ${px}px ${used ? `"${used.name}", ` : ""}${styles.getPropertyValue(own)}`;
  const headline = family("--headline");
  const body = family("--body");
  const squares = visibleSquares(card);
  const headings = `${card.title}BINGO`;
  const labels = squares.join(" ") || "A";
  const own = withinPatience(Promise.all([
    document.fonts.load(`600 100px ${styles.getPropertyValue("--headline")}`, headings),
    document.fonts.load(`600 40px ${styles.getPropertyValue("--body")}`, labels),
  ])).catch(() => undefined);
  if (font) {
    await withinPatience(document.fonts.load(`${font.weight} 40px "${font.name}"`, headings + labels)).catch(() => {
      used = null;
    });
  }
  await own;

  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  const measureWith = (font: (px: number) => string): Measure => (text, px) => {
    ctx.font = font(px);
    return ctx.measureText(text).width;
  };

  const scaled = (value: number) => Math.round(value * (size.width / 2000));
  const title = card.title
    ? fitText(card.title, {
      width: size.width - scaled(200), height: scaled(300), max: scaled(132), min: scaled(72),
      lineHeight: TITLE_LINE, wordMin: scaled(72), brokenMax: scaled(84), maxLines: 3,
    }, measureWith(headline))
    : null;
  const layout = layoutImage(size, card.header, title ? title.lines.length * title.size * TITLE_LINE : 0);
  const { unit, left, top, headerHeight, cellWidth, cellHeight } = layout;
  const gridTop = top + headerHeight;
  const width = cellWidth * SIZE;
  const height = headerHeight + cellHeight * SIZE;

  ctx.fillStyle = inks.page;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const writeLines = (lines: string[], x: number, y: number, px: number, lineHeight: number, direction: CanvasDirection) => {
    ctx.direction = direction;
    lines.forEach((line, at) => ctx.fillText(line, x, y + px * lineHeight * (at + 0.5) + px * 0.32));
  };

  if (title) {
    ctx.fillStyle = inks.text;
    ctx.font = headline(title.size);
    writeLines(title.lines, size.width / 2, layout.titleTop, title.size, TITLE_LINE, directionOf(card.title));
  }

  if (headerHeight) {
    ctx.fillStyle = inks.square;
    ctx.fillRect(left, top, width, headerHeight);
    ctx.fillStyle = inks.text;
    const px = Math.round(headerHeight * 0.66);
    ctx.font = headline(px);
    [..."BINGO"].forEach((letter, at) => writeLines([letter], left + (at + 0.5) * cellWidth, top + (headerHeight - px) / 2, px, 1, "ltr"));
  }

  const scale = Math.min(cellWidth, cellHeight) / 360;
  const padding = 24 * scale;
  const check = 60 * scale;
  squares.forEach((text, index) => {
    const x = left + (index % SIZE) * cellWidth;
    const y = gridTop + Math.floor(index / SIZE) * cellHeight;
    const marked = marks[index];
    ctx.fillStyle = marked ? inks.marked : inks.square;
    ctx.fillRect(x, y, cellWidth, cellHeight);
    if (marked) {
      const [right, bottom] = [x + cellWidth, y + cellHeight];
      ctx.strokeStyle = inks.onMarked;
      ctx.lineWidth = 7 * scale;
      ctx.beginPath();
      ctx.moveTo(right - 54 * scale, bottom - 34 * scale);
      ctx.lineTo(right - 42 * scale, bottom - 22 * scale);
      ctx.lineTo(right - 20 * scale, bottom - 48 * scale);
      ctx.stroke();
    }
    if (!text) return;
    const room = cellHeight - padding - check;
    const min = Math.round(16 * unit);
    const fit = fitText(text, {
      width: cellWidth - padding * 2, height: room, max: Math.round(62 * scale), min,
      lineHeight: LINE, wordMin: min, brokenMax: Math.round(36 * scale),
    }, measureWith(body));
    ctx.fillStyle = marked ? inks.onMarked : inks.text;
    ctx.font = body(fit.size);
    const space = room - fit.lines.length * fit.size * LINE;
    writeLines(fit.lines, x + cellWidth / 2, marked ? y + padding + space / 2 : y + (cellHeight - room + space) / 2, fit.size, LINE, directionOf(text));
  });

  ctx.strokeStyle = inks.text;
  ctx.lineWidth = 3 * unit;
  ctx.beginPath();
  for (let line = 1; line < SIZE; line += 1) {
    ctx.moveTo(left + line * cellWidth, top);
    ctx.lineTo(left + line * cellWidth, top + height);
    ctx.moveTo(left, gridTop + line * cellHeight);
    ctx.lineTo(left + width, gridTop + line * cellHeight);
  }
  if (headerHeight) {
    ctx.moveTo(left, gridTop);
    ctx.lineTo(left + width, gridTop);
  }
  ctx.stroke();
  ctx.lineWidth = 8 * unit;
  ctx.strokeRect(left, top, width, height);
  return { canvas, fellBack: used !== font };
}

export async function cardImage(state: BingoState, size: ImageSize, font: CardFont | null): Promise<{ blob: Blob; fellBack: boolean }> {
  const { canvas, fellBack } = await drawCard(state, size, font);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The image came back empty"))), "image/png");
  });
  return { blob, fellBack };
}
