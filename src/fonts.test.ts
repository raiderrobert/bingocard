import { describe, expect, it } from "vitest";
import { fontAddress, fontList, isFontName, searchFonts } from "./fonts";

describe("fonts", () => {
  it("bundles a full list of safe names, each with a real weight", async () => {
    const fonts = await fontList();
    expect(fonts.length).toBeGreaterThan(1900);
    expect(new Set(fonts.map((font) => font.name)).size).toBe(fonts.length);
    for (const font of fonts) {
      expect(isFontName(font.name)).toBe(true);
      expect(font.weight % 100).toBe(0);
    }
    const named = (name: string) => fonts.find((font) => font.name === name)!;
    expect(named("Lobster").weight).toBe(400);
    expect(named("Lato").weight).toBe(700);
    expect(named("Inter").weight).toBe(600);
    expect(fontAddress(named("Noto Sans JP"))).toBe("https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@600&display=swap");
    expect(fontAddress(named("Molle"))).toBe("https://fonts.googleapis.com/css2?family=Molle:ital,wght@1,400&display=swap");
  });

  it("refuses names that could break out of an address or a style", () => {
    for (const bad of ["", " Inter", "Inter ", "A  B", 'A"B', "A&text=x", "A:wght", "A;b", "A\nB", "é", "x".repeat(61), 5, null]) expect(isFontName(bad)).toBe(false);
  });

  it("ranks matches at the start of a name first", async () => {
    const fonts = await fontList();
    const found = searchFonts(fonts, " sans  jp").map((font) => font.name);
    expect(found).toContain("Noto Sans JP");
    const names = searchFonts(fonts, "rob").map((font) => font.name);
    expect(names[0]).toBe("Roboto");
    expect(searchFonts(fonts, "")).toBe(fonts);
    expect(searchFonts(fonts, "zzzz")).toEqual([]);
  });
});
