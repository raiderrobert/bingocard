import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { addList, cardTitle, ideas, openBingo, play, restPointer, savedCard, savedTitles, shown, square, titleField } from "./helpers";

/** Written by the first live version, before cards had colors, fonts, headers or ideas. */
const live = JSON.parse(await readFile(new URL("./fixtures/live-format.json", import.meta.url), "utf8")) as {
  storage: Record<string, string>;
  links: Record<string, string>;
};
const saved = (index: number) => (index === 12 ? "Hidden center" : index === 3 ? "雨 “quoted” <b>" : index === 24 ? "" : `Saved ${index + 1}`);

test("cards saved by the first version open unchanged, and aren't rewritten by looking at them", async ({ page }) => {
  await page.addInitScript((storage) => {
    if (localStorage.length === 0) for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value);
  }, live.storage);
  await openBingo(page);
  await expect(cardTitle(page)).toHaveText("Rainy day bingo ☔");
  expect(await shown(page)).toEqual(Array.from({ length: 25 }, (_, index) => (index === 12 ? "Tea break" : saved(index))));
  const marked = () => page.locator(".bingo-square[data-marked]").evaluateAll((squares) => squares.map((element) => Number((element as HTMLElement).dataset.square)));
  expect(await marked()).toEqual([0, 7, 12, 24]);
  await restPointer(page);
  await expect(square(page, 1)).toHaveCSS("background-color", "rgb(46, 91, 76)");
  await expect(square(page, 2)).toHaveCSS("background-color", "rgb(251, 248, 242)");
  await expect(square(page, 2)).toHaveCSS("color", "rgb(30, 27, 23)");
  await expect(page.locator(".bingo-letter").first()).toBeHidden();
  await expect(savedTitles(page)).toHaveText(["Rainy day bingo ☔", "Second card"]);
  await savedCard(page, "Second card").click();
  expect(await shown(page)).toEqual(Array.from({ length: 25 }, (_, index) => saved(index)));
  expect(await marked()).toEqual([0, 7, 24]);
  await savedCard(page, "Rainy day").click();
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual(live.storage);
  await page.getByRole("button", { name: "Free space", exact: true }).click();
  expect((await shown(page))[12]).toBe("Hidden center");
});

test("links made by the first version still open with their marks", async ({ page }) => {
  await openBingo(page, `/bingo/${live.links.freeWithMarks}`);
  await expect(cardTitle(page)).toHaveText("Rainy day bingo ☔");
  expect((await shown(page))[12]).toBe("Tea break");
  for (const [number, pressed] of [[1, "true"], [2, "false"], [8, "true"], [13, "true"], [25, "true"]] as const) {
    await expect(square(page, number)).toHaveAttribute("aria-pressed", pressed);
  }
  await restPointer(page);
  await expect(square(page, 2)).toHaveCSS("background-color", "rgb(251, 248, 242)");
});

test("the list shows each card with its date, newest first, and keeps everything about it", async ({ page }) => {
  await openBingo(page);
  await expect(page.getByText("Saved in this browser only.")).toBeVisible();
  await titleField(page).fill("First");
  await addList(page, ["Kept idea"]);
  await page.getByRole("button", { name: "Plum" }).click();
  await page.getByRole("button", { name: "BINGO header" }).click();
  await page.getByRole("button", { name: "New card" }).click();
  await expect(ideas(page)).toHaveCount(0);
  await restPointer(page);
  await expect(square(page, 1)).toHaveCSS("background-color", "rgb(251, 248, 242)");
  await titleField(page).fill("Second");
  await expect(savedTitles(page)).toHaveText(["Second", "First"]);
  await expect(savedCard(page, "First")).toContainText(/Changed .*\d/);
  await expect(savedCard(page, "Second")).toHaveAttribute("aria-current", "true");
  const corner = await savedCard(page, "First").locator("canvas").evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext("2d")!.getImageData(7, 7, 1, 1).data].slice(0, 3));
  expect(corner).toEqual([243, 234, 236]);

  await savedCard(page, "First").click();
  await expect(ideas(page)).toHaveText(["Kept idea"]);
  await expect(page.locator(".bingo-letter").first()).toBeVisible();
  await restPointer(page);
  await expect(square(page, 1)).toHaveCSS("background-color", "rgb(243, 234, 236)");
  await expect(savedTitles(page)).toHaveText(["Second", "First"]);

  await page.getByRole("button", { name: "Duplicate this card" }).click();
  await expect(cardTitle(page)).toHaveText("First copy");
  await expect(ideas(page)).toHaveText(["Kept idea"]);
  await titleField(page).fill("Changed copy");
  await expect(savedTitles(page)).toHaveText(["Changed copy", "Second", "First"]);
});

test("a card with no date shows none, and keeps none after deleting and undoing", async ({ page }) => {
  await page.addInitScript(() => {
    if (localStorage.length > 0) return;
    const card = { title: "Undated", squares: Array(25).fill("x"), free: false, freeText: "Free space" };
    localStorage.setItem("bingo-card:old", JSON.stringify({ card, marks: Array(25).fill(false) }));
  });
  await openBingo(page);
  await expect(savedCard(page, "Undated")).toHaveText("Undated");
  await page.getByRole("button", { name: "Delete this card" }).click();
  await expect(savedTitles(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(savedCard(page, "Undated")).toHaveText("Undated");
});

test("a card saved or deleted in another tab shows up in the list", async ({ page, context }) => {
  await openBingo(page);
  await titleField(page).fill("Here");
  const other = await context.newPage();
  await openBingo(other);
  await other.getByRole("button", { name: "New card" }).click();
  await titleField(other).fill("There");
  await expect(savedTitles(page)).toHaveText(["There", "Here"]);
  await other.getByRole("button", { name: "Delete this card" }).click();
  await expect(savedTitles(page)).toHaveText(["Here"]);
  await expect(cardTitle(page)).toHaveText("Here");
  await play(page);
});
