/** Where things go in a downloaded image. No DOM. */
import { SIZE } from "./card";

export interface ImageSize {
  id: string;
  name: string;
  width: number;
  height: number;
  /** Space kept clear at the top and bottom, as a share of the height. */
  clear: number;
}

/** The social sizes are twice what those sites show. Print is US Letter at 300 dots per inch. */
export const IMAGE_SIZES: readonly ImageSize[] = [
  { id: "square", name: "Square", width: 2160, height: 2160, clear: 0.05 },
  { id: "post", name: "Instagram post", width: 2160, height: 2700, clear: 0.05 },
  { id: "story", name: "Story", width: 2160, height: 3840, clear: 0.13 },
  { id: "print", name: "Print", width: 2550, height: 3300, clear: 0.05 },
];

export interface ImageLayout {
  /** How big to draw lines and the title, where 1 is a 2000px wide image. */
  unit: number;
  titleTop: number;
  left: number;
  /** The top of the frame. */
  top: number;
  headerHeight: number;
  cellWidth: number;
  cellHeight: number;
}

/** Squares may be a little taller or wider than square to use the page. */
const TALLEST = 1.25;
const FLATTEST = 0.8;
const HEADER = 0.42;

/** Centers the title and grid on the page, as large as they fit. */
export function layoutImage(size: ImageSize, header: boolean, titleHeight: number): ImageLayout {
  const unit = size.width / 2000;
  const titleBlock = titleHeight ? titleHeight + 56 * unit : 0;
  const width = size.width - 200 * unit;
  const height = size.height * (1 - 2 * size.clear) - titleBlock;
  const headerShare = header ? HEADER : 0;
  const cellWidth = Math.floor(Math.min(width / SIZE, height / (FLATTEST * SIZE + headerShare)));
  const headerHeight = Math.floor(cellWidth * headerShare);
  const cellHeight = Math.floor(Math.min(cellWidth * TALLEST, (height - headerHeight) / SIZE));
  const top = Math.round((size.height - titleBlock - headerHeight - cellHeight * SIZE) / 2) + titleBlock;
  return {
    unit, headerHeight, cellWidth, cellHeight, top,
    titleTop: top - titleBlock,
    left: Math.round((size.width - cellWidth * SIZE) / 2),
  };
}
