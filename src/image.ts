import { fitText, SIZE, visibleSquares, type BingoState, type Measure } from "./card";

/** Draws a card as a standalone 2000px wide image in the page's inks. */
const WIDTH = 2000;
const MARGIN = 100;
const CELL = (WIDTH - MARGIN * 2) / SIZE;
const PADDING = 24;
const LINE = 1.16;
/** The strip along the bottom of a square that holds the check. */
const CHECK = 60;

export interface ImageStyle {
  paper: string;
  square: string;
  ink: string;
  green: string;
  headline: string;
  body: string;
}

export function readImageStyle(): ImageStyle {
  const root = getComputedStyle(document.documentElement);
  const value = (name: string) => root.getPropertyValue(name).trim();
  return {
    paper: value("--paper"),
    square: value("--square"),
    ink: value("--ink"),
    green: value("--green"),
    headline: value("--headline"),
    body: value("--body"),
  };
}

const RTL = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const directionOf = (text: string): CanvasDirection => (RTL.test(text.match(/\p{L}/u)?.[0] ?? "") ? "rtl" : "ltr");

export async function drawCard(state: BingoState, style = readImageStyle()): Promise<HTMLCanvasElement> {
  const { card, marks } = state;
  const squares = visibleSquares(card);
  const titleFont = (size: number) => `600 ${size}px ${style.headline}`;
  const squareFont = (size: number) => `600 ${size}px ${style.body}`;
  // Canvas text does not wait for web fonts, and each file covers only part of Unicode.
  await Promise.all([
    document.fonts.load(titleFont(100), card.title || "A"),
    document.fonts.load(squareFont(40), squares.join(" ") || "A"),
  ]).catch(() => undefined);

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  const measureWith = (font: (size: number) => string): Measure => (text, size) => {
    ctx.font = font(size);
    return ctx.measureText(text).width;
  };

  const title = card.title
    ? fitText(card.title, { width: WIDTH - MARGIN * 2, height: 400, max: 132, min: 72, lineHeight: 1.08, wordMin: 72, brokenMax: 84, maxLines: 3 }, measureWith(titleFont))
    : null;
  const titleHeight = title ? title.lines.length * title.size * 1.08 : 0;
  const gridTop = title ? MARGIN + titleHeight + 56 : MARGIN;

  canvas.width = WIDTH;
  canvas.height = Math.ceil(gridTop + CELL * SIZE + MARGIN);
  ctx.fillStyle = style.paper;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";

  const writeLines = (lines: string[], x: number, top: number, size: number, lineHeight: number, direction: CanvasDirection) => {
    ctx.direction = direction;
    lines.forEach((line, index) => ctx.fillText(line, x, top + size * lineHeight * (index + 0.5) + size * 0.32));
  };

  if (title) {
    ctx.fillStyle = style.ink;
    ctx.font = titleFont(title.size);
    writeLines(title.lines, WIDTH / 2, MARGIN, title.size, 1.08, directionOf(card.title));
  }

  squares.forEach((text, index) => {
    const x = MARGIN + (index % SIZE) * CELL;
    const y = gridTop + Math.floor(index / SIZE) * CELL;
    ctx.fillStyle = marks[index] ? style.green : style.square;
    ctx.fillRect(x, y, CELL, CELL);
    if (marks[index]) {
      ctx.strokeStyle = style.paper;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(x + CELL - 54, y + CELL - 34);
      ctx.lineTo(x + CELL - 42, y + CELL - 22);
      ctx.lineTo(x + CELL - 20, y + CELL - 48);
      ctx.stroke();
    }
    if (!text) return;
    // Text is the same size marked or not, and moves up to make room for a check.
    const height = CELL - PADDING - CHECK;
    const fit = fitText(text, { width: CELL - PADDING * 2, height, max: 62, min: 20, lineHeight: LINE, wordMin: 20, brokenMax: 36 }, measureWith(squareFont));
    ctx.fillStyle = marks[index] ? style.paper : style.ink;
    ctx.font = squareFont(fit.size);
    const space = height - fit.lines.length * fit.size * LINE;
    const top = marks[index] ? y + PADDING + space / 2 : y + (CELL - height + space) / 2;
    writeLines(fit.lines, x + CELL / 2, top, fit.size, LINE, directionOf(text));
  });

  ctx.strokeStyle = style.ink;
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let line = 1; line < SIZE; line += 1) {
    ctx.moveTo(MARGIN + line * CELL, gridTop);
    ctx.lineTo(MARGIN + line * CELL, gridTop + CELL * SIZE);
    ctx.moveTo(MARGIN, gridTop + line * CELL);
    ctx.lineTo(MARGIN + CELL * SIZE, gridTop + line * CELL);
  }
  ctx.stroke();
  ctx.lineWidth = 8;
  ctx.strokeRect(MARGIN, gridTop, CELL * SIZE, CELL * SIZE);
  return canvas;
}

export async function cardImage(state: BingoState): Promise<Blob> {
  const canvas = await drawCard(state);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The image came back empty"))), "image/png");
  });
}
