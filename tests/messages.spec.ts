import { expect, test, type Page } from "@playwright/test";
import {
  addList, cardTitle, edit, fillCard, ideas, openBingo, play, restPointer, savedCard, shown, square, squareField, status, stubClipboard, titleField,
  typeIn, words,
} from "./helpers";

const box = (page: Page) => page.locator("#bingo-status");
const undo = (page: Page) => page.getByRole("button", { name: "Undo" });
const dismiss = (page: Page) => page.getByRole("button", { name: "Dismiss" });
const shuffle = (page: Page) => page.getByRole("button", { name: "Shuffle" });
const full = [...words.slice(0, 12), "Free space", ...words.slice(12)];

/** Opens the maker on a stopped clock, so messages last exactly as long as a test says. */
async function openStopped(page: Page): Promise<void> {
  await page.clock.install({ time: new Date("2026-01-01T10:00:00Z") });
  await openBingo(page);
  await page.clock.pauseAt(new Date("2026-01-01T11:00:00Z"));
}

test("a message with Undo leaves after six seconds, and the shortcut still works", async ({ page }) => {
  await openStopped(page);
  await fillCard(page, words);
  await restPointer(page);
  await page.clock.runFor(5900);
  await expect(undo(page)).toBeVisible();
  await page.clock.runFor(200);
  await expect(status(page)).toBeEmpty();
  await expect(undo(page)).toBeHidden();
  await expect(dismiss(page)).toBeHidden();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(status(page)).toHaveText("Undone.");
  expect((await shown(page)).filter(Boolean)).toEqual(["Free space"]);
  await expect(ideas(page)).toHaveCount(24);
});

test("pointing at a message or focusing it holds it open", async ({ page }) => {
  await openStopped(page);
  await fillCard(page, words);
  await status(page).hover();
  await page.clock.runFor(20_000);
  await expect(undo(page)).toBeVisible();
  await restPointer(page);
  await page.clock.runFor(5900);
  await expect(undo(page)).toBeVisible();
  await undo(page).focus();
  await page.clock.runFor(20_000);
  await expect(undo(page)).toBeFocused();
  await shuffle(page).focus();
  await page.clock.runFor(5900);
  await expect(undo(page)).toBeVisible();
  await page.clock.runFor(200);
  await expect(undo(page)).toBeHidden();
  await expect(shuffle(page)).toBeFocused();
});

test("dismissing puts the focus back where it was", async ({ page }) => {
  await openBingo(page);
  await fillCard(page, words);
  await shuffle(page).focus();
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText("Shuffled.");
  await dismiss(page).focus();
  await page.keyboard.press("Enter");
  await expect(status(page)).toBeEmpty();
  await expect(shuffle(page)).toBeFocused();
});

test("a deleted card can be brought back until the message is dismissed or something changes", async ({ page }) => {
  await stubClipboard(page);
  await openStopped(page);
  await titleField(page).fill("Keep");
  await page.getByRole("button", { name: "New card" }).click();
  await titleField(page).fill("Gone");
  await page.getByRole("button", { name: "Delete this card" }).click();
  await restPointer(page);
  await page.clock.runFor(600_000);
  await expect(status(page)).toHaveText("Deleted “Gone”.");

  await page.getByRole("button", { name: "Copy share link" }).click();
  await expect(status(page)).toHaveText("Link copied.");
  await restPointer(page);
  await page.clock.runFor(8100);
  await expect(status(page)).toHaveText("Deleted “Gone”.");
  await page.getByRole("button", { name: "New card" }).click();
  await savedCard(page, "Keep").click();
  await undo(page).click();
  await expect(cardTitle(page)).toHaveText("Gone");
  await expect(savedCard(page, "Keep")).toBeVisible();

  await page.getByRole("button", { name: "Delete this card" }).click();
  await dismiss(page).click();
  await expect(status(page)).toBeEmpty();
  await square(page, 1).focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(cardTitle(page)).toHaveText("Gone");

  await page.getByRole("button", { name: "Delete this card" }).click();
  await titleField(page).fill("Kept and changed");
  await expect(status(page)).toBeEmpty();
  await square(page, 1).focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(cardTitle(page)).toHaveText("Keep");
  await expect(savedCard(page, "Gone")).toHaveCount(0);
});

test("the shortcut takes back only the last change, whatever it was", async ({ page }) => {
  await openBingo(page);
  await fillCard(page, words);
  const back = () => page.keyboard.press("ControlOrMeta+z");
  await shuffle(page).click();
  await typeIn(page, 1, "Newer work");
  await page.keyboard.press("Escape");
  const typed = await shown(page);
  await back();
  const mixed = await shown(page);
  expect(mixed.slice(1)).toEqual(typed.slice(1));
  expect(mixed[0]).not.toBe("Newer work");
  await back();
  expect(await shown(page)).toEqual(mixed);

  await page.getByRole("button", { name: "BINGO header" }).click();
  await back();
  await expect(page.locator(".bingo-letter").first()).toBeHidden();
  await play(page);
  await square(page, 2).click();
  await expect(square(page, 2)).toHaveAttribute("aria-pressed", "true");
  await back();
  await expect(square(page, 2)).toHaveAttribute("aria-pressed", "false");
  await edit(page);
  await addList(page, ["Extra"]);
  await expect(page.locator("#bingo-add")).toBeFocused();
  await page.keyboard.type("x");
  await back();
  await expect(ideas(page)).toHaveText(["Extra"]);
  await page.locator("#bingo-fill").focus();
  await back();
  await expect(ideas(page)).toHaveCount(0);
});

test("typing keeps the browser's own undo", async ({ page }) => {
  await openBingo(page);
  await fillCard(page, words);
  await shuffle(page).click();
  const mixed = await shown(page);
  await square(page, 1).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type("!");
  await expect(squareField(page)).toHaveText(`${mixed[0]}!`);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(squareField(page)).toHaveText(mixed[0]);
  await expect(squareField(page)).toBeFocused();
  expect(await shown(page)).toEqual(mixed);
});

test("an undo never overwrites a change from another tab", async ({ page, context }) => {
  await openBingo(page);
  await fillCard(page, words);
  await shuffle(page).click();
  const other = await context.newPage();
  await openBingo(other);
  await typeIn(other, 1, "From the other tab");
  await expect(square(page, 1)).toContainText("From the other tab");
  await expect(undo(page)).toBeHidden();
  const now = await shown(page);
  await shuffle(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
  expect(await shown(page)).toEqual(now);
  expect(now).not.toEqual(full);
});

test("messages stay off the card on wide screens and off the square being typed in on phones", async ({ page }) => {
  await openBingo(page);
  await fillCard(page, words);
  const { width, height } = page.viewportSize()!;
  const overlaps = async (selector: string) => {
    const [a, b] = [(await box(page).boundingBox())!, (await page.locator(selector).boundingBox())!];
    return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  };
  if (width > 860) {
    for (const size of [{ width, height }, { width: 1024, height: 768 }]) {
      await page.setViewportSize(size);
      for (const top of [0, 200, 5000]) {
        await page.evaluate((y) => scrollTo(0, y), top);
        await expect(undo(page)).toBeInViewport();
        expect(await overlaps("#bingo-card")).toBe(false);
        if (top === 0) expect(await overlaps("#bingo-panel")).toBe(false);
      }
    }
  }
  for (const number of [1, 3, 11, 15, 21, 25]) {
    await shuffle(page).click();
    await expect(undo(page)).toBeVisible();
    await square(page, number).click();
    await expect(squareField(page)).toBeFocused();
    await expect(undo(page)).toBeInViewport();
    expect(await overlaps(`[data-square="${number - 1}"]`)).toBe(false);
    for (const by of [120, -240]) {
      await page.evaluate((y) => scrollBy(0, y), by);
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      expect(await overlaps(`[data-square="${number - 1}"]`)).toBe(false);
    }
  }
  const edges = (await box(page).boundingBox())!;
  expect(edges.x).toBeGreaterThanOrEqual(0);
  expect(edges.x + edges.width).toBeLessThanOrEqual(width);
});
