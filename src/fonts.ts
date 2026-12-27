/** Google fonts for the card: the bundled list, searching it, and loading one. */

export interface CardFont {
  name: string;
  /** The weight to ask for and draw with. Not every family has semibold. */
  weight: number;
  italic: boolean;
}

const STYLES = "https://fonts.googleapis.com/css2";
const PATIENCE = 12_000;

/** The shape every family name has. A name must also be on the list before it is used. */
export function isFontName(value: unknown): value is string {
  return typeof value === "string" && value.length <= 60 && /^[A-Za-z0-9]+( [A-Za-z0-9]+)*$/.test(value);
}

let list: Promise<CardFont[]> | null = null;

/** Every family, most popular first. A failed download is tried again next time. */
export function fontList(): Promise<CardFont[]> {
  list ??= import("./google-fonts.json").then(
    ({ default: entries }) => (entries as [string, number, 1?][]).map(([name, weight, italic]) => ({ name, weight, italic: italic === 1 })),
    (error) => {
      list = null;
      throw error;
    },
  );
  return list;
}

/** Families whose name starts with the search come first, then those with a word that does, then the rest. */
export function searchFonts(fonts: CardFont[], search: string): CardFont[] {
  const wanted = search.trim().toLowerCase().replace(/\s+/g, " ");
  if (!wanted) return fonts;
  const ranked: CardFont[][] = [[], [], []];
  for (const font of fonts) {
    const name = font.name.toLowerCase();
    if (name.startsWith(wanted)) ranked[0].push(font);
    else if (name.includes(` ${wanted}`)) ranked[1].push(font);
    else if (name.includes(wanted)) ranked[2].push(font);
  }
  return ranked.flat();
}

/** Names the font and nothing else: no card text ever goes into a request. */
export function fontAddress({ name, weight, italic }: CardFont): string {
  return `${STYLES}?family=${name.replaceAll(" ", "+")}:${italic ? `ital,wght@1,${weight}` : `wght@${weight}`}&display=swap`;
}

function stylesheet(font: CardFont): Promise<void> {
  const href = fontAddress(font);
  const present = [...document.head.querySelectorAll<HTMLLinkElement>("link[data-font]")].find((link) => link.href === href);
  if (present?.sheet) return Promise.resolve();
  present?.remove();
  return new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.referrerPolicy = "no-referrer";
    link.dataset.font = font.name;
    link.href = href;
    link.addEventListener("load", () => resolve());
    link.addEventListener("error", () => {
      link.remove();
      reject(new Error("The font's styles didn't load"));
    });
    document.head.append(link);
  });
}

/** Rejects when a font takes too long. */
export function withinPatience<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The font took too long")), PATIENCE);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/**
 * Loads a font from Google along with the parts of it that `text` needs. Rejects if any of that fails.
 * A failed font's styles are taken away, because the browser won't try its files again otherwise.
 * The browser fetches further parts by itself when new characters appear.
 */
export async function loadFont(font: CardFont, text: string): Promise<void> {
  const load = async () => {
    await stylesheet(font);
    await document.fonts.load(`${font.weight} 40px "${font.name}"`, `${text}A`);
    const faces = [...document.fonts].filter((face) => face.family.replaceAll('"', "") === font.name);
    if (faces.length === 0 || faces.some((face) => face.status === "error")) throw new Error("The font's files didn't load");
  };
  try {
    await withinPatience(load());
  } catch (error) {
    document.head.querySelector(`link[data-font="${font.name}"]`)?.remove();
    throw error;
  }
}
