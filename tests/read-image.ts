import type { Page } from "@playwright/test";

export interface SeenImage {
  /** How many colors the title area has. Text brings in many. */
  title: number;
  /** The same for each square. */
  inked: number[];
  /** The color just inside each square's top left corner. */
  corners: string[];
  page: string;
  /** The frame's color and edges. */
  frame: { color: string; left: number; top: number; right: number; bottom: number };
}

/** Reads a downloaded card back: finds the frame by looking inward from the edges, then the squares inside it. */
export async function readImage(page: Page, bytes: Buffer, header = false): Promise<SeenImage> {
  return page.evaluate(async ([data, hasHeader]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const { width, height } = image;
    const canvas = Object.assign(document.createElement("canvas"), { width, height });
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const color = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3).join();
    const colors = (x: number, y: number, w: number, h: number) => {
      const pixels = ctx.getImageData(x, y, w, h).data;
      const found = new Set<number>();
      for (let index = 0; index < pixels.length; index += 4) found.add((pixels[index] << 16) | (pixels[index + 1] << 8) | pixels[index + 2]);
      return found.size;
    };
    const paper = color(2, 2);
    const inward = (x: number, y: number, dx: number, dy: number) => {
      while (color(x, y) === paper) {
        x += dx;
        y += dy;
      }
      return dx ? x : y;
    };
    const left = inward(0, height - Math.round(height * 0.4), 1, 0);
    const right = inward(width - 1, height - Math.round(height * 0.4), -1, 0) + 1;
    const bottom = inward(Math.round(width / 2), height - 1, 0, -1) + 1;
    let top = bottom - 1;
    while (top > 0 && color(left + 3, top - 1) !== paper) top -= 1;
    const cell = (right - left) / 5;
    const rows = hasHeader ? top + Math.round(cell * 0.42) : top;
    const row = (bottom - rows) / 5;
    const at = (index: number) => [Math.round(left + (index % 5) * cell), Math.round(rows + Math.floor(index / 5) * row)];
    return {
      title: top > 60 ? colors(left, 0, right - left, top - 12) : 0,
      inked: Array.from({ length: 25 }, (_, index) => colors(at(index)[0] + 20, at(index)[1] + 20, Math.round(cell) - 40, Math.round(row) - 40)),
      corners: Array.from({ length: 25 }, (_, index) => color(at(index)[0] + 14, at(index)[1] + 14)),
      page: paper,
      frame: { color: color(left + 3, bottom - 3), left, top, right, bottom },
    };
  }, [bytes.toString("base64"), header] as const);
}
