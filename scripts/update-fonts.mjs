/**
 * Writes src/google-fonts.json from Google's public font list, most popular first.
 * Each entry is [family, weight], plus 1 when the family only comes in italic.
 * The weight is the one nearest to semibold that the family really has, because
 * Google answers a request for any other with an error.
 */
import { writeFile } from "node:fs/promises";

const SOURCE = "https://fonts.google.com/metadata/fonts";
const PREFERRED = [600, 700, 500, 800, 900, 400, 300, 200, 100, 1000];

const response = await fetch(SOURCE);
if (!response.ok) throw new Error(`${SOURCE} answered ${response.status}`);
const text = await response.text();
const { familyMetadataList: families } = JSON.parse(text.slice(text.indexOf("{")));
if (!Array.isArray(families) || families.length < 1000) throw new Error("The font list looks incomplete, so nothing was written.");

const fonts = [...families]
  .sort((a, b) => a.popularity - b.popularity || a.family.localeCompare(b.family, "en"))
  .map(({ family, fonts: styles, axes = [] }) => {
    if (!/^[A-Za-z0-9 ]+$/.test(family)) throw new Error(`Unexpected family name: ${JSON.stringify(family)}`);
    const upright = Object.keys(styles).filter((style) => /^\d+$/.test(style)).map(Number);
    const italic = upright.length === 0;
    const weights = italic ? Object.keys(styles).map(parseFloat) : upright;
    const axis = axes.find(({ tag }) => tag === "wght");
    const weight = PREFERRED.find((value) => weights.includes(value) || (axis && value >= axis.min && value <= axis.max));
    if (!weight) throw new Error(`No usable weight for ${family}`);
    return italic ? [family, weight, 1] : [family, weight];
  });

await writeFile(new URL("../src/google-fonts.json", import.meta.url), `[\n${fonts.map((font) => JSON.stringify(font)).join(",\n")}\n]\n`);
console.log(`Wrote ${fonts.length} families.`);
