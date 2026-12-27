import { describe, expect, it } from "vitest";
import { IMAGE_SIZES, layoutImage } from "./image-layout";

describe("image layout", () => {
  it.each(IMAGE_SIZES.flatMap((size) => [false, true].flatMap((header) => [0, 140, 340].map((title) => [size.name, header, title, size] as const))))(
    "%s with header %s and a %ipx title stays inside the page", (_, header, title, size) => {
      const { left, top, titleTop, cellWidth, cellHeight, headerHeight } = layoutImage(size, header, title);
      expect(titleTop).toBeGreaterThanOrEqual(size.height * size.clear - 2);
      expect(top).toBeGreaterThanOrEqual(titleTop + title);
      expect(top + headerHeight + cellHeight * 5).toBeLessThanOrEqual(size.height * (1 - size.clear) + 2);
      expect(left).toBeGreaterThanOrEqual(100);
      expect(cellHeight / cellWidth).toBeGreaterThan(0.79);
      expect(cellHeight / cellWidth).toBeLessThanOrEqual(1.25);
      expect(headerHeight > 0).toBe(header);
    },
  );
});
