import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  addList, cardTitle, fillCard, ideas, openBingo, play, savedCard, savedTitles, shown, square, squareField, status, stubClipboard, stubFonts, titleField, typeIn, words,
} from "./helpers";

const alert = (page: Page) => page.locator("#bingo-alert");
const keep = (page: Page) => page.getByRole("button", { name: "Keep this card" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const storedTitles = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("bingo-card:"))
  .map((key) => JSON.parse(localStorage.getItem(key)!).card.title as string).sort());
const asksToLeave = (page: Page) => page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));

async function pickFont(page: Page, name: string): Promise<void> {
  await page.getByRole("combobox", { name: "Font" }).click();
  await page.getByRole("combobox", { name: "Font" }).fill(name);
  await page.getByRole("option", { name, exact: true }).click();
}

const link = `#card=1.${Buffer.from(JSON.stringify(["Link", 0, [...words, "Last"]])).toString("base64url")}`;

test.describe("a card deleted in another tab", () => {
  /** Two tabs on "Shared work", with "Other" also stored. The second tab then deletes the open card. */
  async function deleteElsewhere(page: Page): Promise<Page> {
    await openBingo(page);
    await titleField(page).fill("Other");
    await button(page, "New card").click();
    await titleField(page).fill("Shared work");
    const other = await page.context().newPage();
    await openBingo(other);
    await expect(cardTitle(other)).toHaveText("Shared work");
    await button(other, "Delete this card").click();
    return other;
  }

  test("stays on screen, unsaved, and nothing brings it back unasked", async ({ page }) => {
    await deleteElsewhere(page);
    await expect(alert(page)).toHaveText("This card was deleted in another tab.");
    await expect(keep(page)).toBeVisible();
    await expect(savedCard(page, "Shared work")).toContainText("Not saved");
    expect(await asksToLeave(page)).toBe(true);
    for (const leave of [
      () => button(page, "New card").click(),
      () => button(page, "Duplicate this card").click(),
      () => savedCard(page, "Other").click(),
      () => page.evaluate((hash) => { location.hash = hash; }, link),
    ]) {
      await leave();
      await expect(alert(page)).toContainText("Keep it or delete it here first");
      await expect(cardTitle(page)).toHaveText("Shared work");
      expect(await storedTitles(page)).toEqual(["Other"]);
    }
    await typeIn(page, 1, "Typed after");
    await expect(alert(page)).toHaveText("This card was deleted in another tab.");
    expect(await storedTitles(page)).toEqual(["Other"]);

    await keep(page).click();
    await expect(keep(page)).toBeHidden();
    await expect(alert(page)).toBeEmpty();
    expect(await storedTitles(page)).toEqual(["Other", "Shared work"]);
    expect(await asksToLeave(page)).toBe(false);
    await page.reload();
    await expect(cardTitle(page)).toHaveText("Shared work");
    expect((await shown(page))[0]).toBe("Typed after");
  });

  test("can be let go, and even that can be undone", async ({ page }) => {
    await deleteElsewhere(page);
    await expect(keep(page)).toBeVisible();
    await button(page, "Delete this card").click();
    await expect(cardTitle(page)).toHaveText("Other");
    await expect(keep(page)).toBeHidden();
    await expect(alert(page)).toBeEmpty();
    expect(await storedTitles(page)).toEqual(["Other"]);
    await button(page, "Undo").click();
    await expect(cardTitle(page)).toHaveText("Shared work");
    expect(await storedTitles(page)).toEqual(["Other", "Shared work"]);
  });

  test("keeps typing under way when it goes, and when it comes back", async ({ page }) => {
    await openBingo(page);
    await titleField(page).fill("Shared work");
    const other = await page.context().newPage();
    await openBingo(other);
    await square(page, 1).click();
    await page.keyboard.type("Before");
    await button(other, "Delete this card").click();
    await expect(keep(page)).toBeVisible();
    await expect(squareField(page)).toBeFocused();
    await page.keyboard.type(" and after");
    await expect(squareField(page)).toHaveText("Before and after");
    expect(await storedTitles(page)).toEqual([]);

    await button(other, "Undo").click();
    await expect(cardTitle(other)).toHaveText("Shared work");
    expect((await shown(page))[0]).toBe("Before and after");
    await keep(page).click();
    expect(await storedTitles(page)).toEqual(["Shared work", "Shared work"]);
    expect((await shown(page))[0]).toBe("Before and after");
    expect((await shown(other))[0]).toBe("Before");
  });

  test("goes back to normal if the other tab undoes it", async ({ page }) => {
    const other = await deleteElsewhere(page);
    await expect(keep(page)).toBeVisible();
    await button(other, "Undo").click();
    await expect(keep(page)).toBeHidden();
    await expect(alert(page)).toBeEmpty();
    await expect(savedTitles(page)).toHaveText(["Shared work", "Other"]);
    await titleField(page).fill("Still in step");
    await expect(cardTitle(other)).toHaveText("Still in step");
  });

  test("is noticed when everything is cleared, or when the event never arrived", async ({ page }) => {
    await openBingo(page);
    await titleField(page).fill("Work");
    const other = await page.context().newPage();
    await openBingo(other);
    await other.evaluate(() => localStorage.clear());
    await expect(alert(page)).toHaveText("This card was deleted in another tab.");
    await expect(savedTitles(page)).toHaveText(["Work"]);
    await keep(page).click();
    expect(await storedTitles(page)).toEqual(["Work"]);
    await page.evaluate(() => localStorage.clear());
    await button(page, "New card").click();
    await expect(cardTitle(page)).toHaveText("Work");
    await expect(keep(page)).toBeVisible();
    expect(await storedTitles(page)).toEqual([]);
  });
});

test.describe("undoing a deletion", () => {
  /** Deletes "Delete me" here, which opens "Keep me". The second tab then has "Keep me" open too. */
  async function deleteHere(page: Page): Promise<Page> {
    await openBingo(page);
    await titleField(page).fill("Keep me");
    await button(page, "New card").click();
    await titleField(page).fill("Delete me");
    await button(page, "Delete this card").click();
    await expect(cardTitle(page)).toHaveText("Keep me");
    const other = await page.context().newPage();
    await openBingo(other);
    return other;
  }

  test("leaves an open card that another tab deleted alone", async ({ page }) => {
    const other = await deleteHere(page);
    await button(other, "Delete this card").click();
    await expect(keep(page)).toBeVisible();
    await button(page, "Undo").click();
    await expect(status(page)).toHaveText("“Delete me” is back in your cards.");
    await expect(cardTitle(page)).toHaveText("Keep me");
    await expect(alert(page)).toHaveText("This card was deleted in another tab.");
    await expect(savedCard(page, "Keep me")).toContainText("Not saved");
    expect(await storedTitles(page)).toEqual(["Delete me"]);
    await keep(page).click();
    expect(await storedTitles(page)).toEqual(["Delete me", "Keep me"]);
  });

  test("replaces nothing while storage is blocked, and works once it isn't", async ({ page }) => {
    const other = await deleteHere(page);
    await button(other, "Delete this card").click();
    await expect(keep(page)).toBeVisible();
    await page.evaluate(() => {
      const { setItem } = Storage.prototype;
      Object.assign(window, { unblock: () => { Storage.prototype.setItem = setItem; } });
      Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
    });
    await button(page, "Undo").click();
    await expect(cardTitle(page)).toHaveText("Keep me");
    await expect(alert(page)).toContainText("bringing back “Delete me” would replace this card");
    await expect(button(page, "Undo")).toBeVisible();
    await page.evaluate(() => (window as unknown as { unblock(): void }).unblock());
    await button(page, "Undo").click();
    await expect(cardTitle(page)).toHaveText("Keep me");
    await expect(alert(page)).toHaveText("This card was deleted in another tab.");
    expect(await storedTitles(page)).toEqual(["Delete me"]);
  });

  test("never replaces an unsaved copy of a shared card", async ({ page }) => {
    await deleteHere(page);
    await page.evaluate(() => {
      const { setItem } = Storage.prototype;
      Object.assign(window, { unblock: () => { Storage.prototype.setItem = setItem; } });
      Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
    });
    await page.evaluate((hash) => { location.hash = hash; }, link);
    await button(page, "Make my own copy").click();
    await expect(alert(page)).toContainText("isn't saving your card");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(cardTitle(page)).toHaveText("Link");
    await expect(alert(page)).toContainText("bringing back “Delete me” would replace this card");
    await page.evaluate(() => (window as unknown as { unblock(): void }).unblock());
    await button(page, "Undo").click();
    await expect(cardTitle(page)).toHaveText("Delete me");
    await expect(alert(page)).toBeEmpty();
    expect(await storedTitles(page)).toEqual(["Delete me", "Keep me", "Link"]);
  });

  test("doesn't touch a version another tab brought back", async ({ page }) => {
    await openBingo(page);
    await titleField(page).fill("Shared work");
    const other = await page.context().newPage();
    await openBingo(other);
    await button(other, "Delete this card").click();
    await expect(keep(page)).toBeVisible();
    await titleField(page).fill("My version");
    await button(other, "Undo").click();
    await expect(cardTitle(other)).toHaveText("Shared work");
    await button(page, "Delete this card").click();
    expect(await storedTitles(page)).toEqual(["Shared work"]);
    await button(page, "Undo").click();
    await expect(cardTitle(page)).toHaveText("My version");
    expect(await storedTitles(page)).toEqual(["My version", "Shared work"]);
  });
});

test("the shortcut works right after actions that move the focus", async ({ page }) => {
  await openBingo(page);
  const back = () => page.keyboard.press("ControlOrMeta+z");
  await titleField(page).fill("First");
  await button(page, "New card").click();
  await titleField(page).fill("Second");
  await button(page, "Delete this card").click();
  await back();
  await expect(cardTitle(page)).toHaveText("Second");

  for (const next of ["New card", "Duplicate this card"]) {
    await button(page, "Delete this card").click();
    await button(page, next).click();
    await back();
    await expect(cardTitle(page)).toHaveText("Second");
  }

  await button(page, "Delete this card").click();
  await page.evaluate((hash) => { location.hash = hash; }, link);
  await button(page, "Make my own copy").click();
  await back();
  await expect(cardTitle(page)).toHaveText("Second");

  await addList(page, ["One idea"]);
  await expect(ideas(page)).toHaveCount(1);
  await back();
  await expect(ideas(page)).toHaveCount(0);
  await page.locator("#bingo-add").focus();
  await addList(page, ["One", "Two"]);
  await back();
  await expect(ideas(page)).toHaveCount(0);

  await addList(page, ["Kept", "Dropped"]);
  await ideas(page).last().click();
  await button(page, "Delete idea").click();
  await expect(ideas(page)).toHaveCount(1);
  await back();
  await expect(ideas(page)).toHaveCount(2);

  await stubFonts(page.context());
  await pickFont(page, "Lobster");
  await expect(status(page)).toHaveText("Font changed.");
  await back();
  await expect(page.getByRole("combobox", { name: "Font" })).toHaveValue("Source Serif and Newsreader");
});

test("a card found missing shows as not saved at once", async ({ page }) => {
  await openBingo(page);
  await titleField(page).fill("Work");
  await page.evaluate(() => localStorage.clear());
  await button(page, "New card").click();
  await expect(keep(page)).toBeVisible();
  await expect(savedCard(page, "Work")).toContainText("Not saved");
});

test("MCP looks like the other outlined buttons", async ({ page }) => {
  await openBingo(page);
  const look = (name: string) => button(page, name).evaluate((element) => {
    const { borderTopWidth, borderTopColor, color, textTransform, fontWeight } = getComputedStyle(element);
    const { width, height } = element.getBoundingClientRect();
    return { borderTopWidth, borderTopColor, color, textTransform, fontWeight, width, height };
  });
  expect(await look("MCP")).toEqual(await look("Copy share link"));
});

test("an untitled card has a real heading while playing and when shared", async ({ page }) => {
  const copied = await stubClipboard(page);
  await openBingo(page);
  await fillCard(page, words);
  const headings = async () => (await new AxeBuilder({ page }).withRules(["empty-heading"]).analyze()).violations.map((violation) => violation.nodes.map((node) => node.html));
  expect(await headings()).toEqual([]);
  const heading = page.getByRole("heading", { name: "Untitled card" });
  await play(page);
  await expect(heading).toBeVisible();
  expect(await headings()).toEqual([]);
  await button(page, "Copy share link").click();
  await expect(status(page)).toContainText("Link copied");
  const url = await copied();
  await button(page, "Edit").click();
  await expect(cardTitle(page)).toBeEmpty();
  await page.goto("about:blank");
  await page.goto(url);
  await expect(heading).toBeVisible();
  expect(await headings()).toEqual([]);
  await button(page, "Make my own copy").click();
  await expect(cardTitle(page)).toBeEmpty();
});

test("a card from the tool shows as not saved when storage is blocked", async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
    Object.defineProperty(document, "modelContext", { value: { registerTool: async (tool: object) => void Object.assign(window, { tool }) } });
  });
  await openBingo(page);
  await page.evaluate((squares) => (window as unknown as { tool: { execute(input: unknown, options: object): unknown } }).tool.execute({ title: "From the tool", squares }, {}), words);
  await expect(cardTitle(page)).toHaveText("From the tool");
  await expect(savedCard(page, "From the tool")).toContainText("Not saved");
});

test("two clicks while a font loads make one image", async ({ page }) => {
  await openBingo(page);
  const fonts = await stubFonts(page.context());
  let release = () => {};
  fonts.held = new Promise((resolve) => { release = resolve; });
  let files = 0;
  page.on("download", () => { files += 1; });
  await fillCard(page, words);
  await pickFont(page, "Lobster");
  await expect.poll(() => fonts.files.length).toBeGreaterThan(0);
  const click = () => page.locator("#bingo-download").evaluate((element: HTMLElement) => element.click());
  await click();
  await click();
  release();
  await expect(status(page)).toHaveText("Image ready. Look in your downloads.");
  await page.waitForTimeout(500);
  expect(files).toBe(1);
  await click();
  await expect.poll(() => files).toBe(2);
});

test("the image falls back to the site's font when a part of the card's font never arrives", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const drawn: string[] = [];
    Object.assign(window, { drawn });
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
      drawn.push(this.font);
      fillText.call(this, text, x, y);
    };
  });
  await openBingo(page);
  const fonts = await stubFonts(page.context());
  await fillCard(page, words);
  await pickFont(page, "Lobster");
  await expect(page.locator("#bingo-font-status")).toBeEmpty();
  await expect(square(page, 1)).toHaveCSS("font-family", /^"?Lobster/);
  let release = () => {};
  fonts.held = new Promise((resolve) => { release = resolve; });
  await typeIn(page, 1, "雨");
  await expect.poll(() => fonts.files.length).toBe(2);
  const download = page.waitForEvent("download");
  await page.locator("#bingo-download").click();
  await expect(page.locator("#bingo-download")).toHaveAttribute("aria-disabled", "true");
  await page.waitForTimeout(300);
  await page.clock.fastForward(13_000);
  await download;
  await expect(status(page)).toContainText("site's font");
  const drawn = await page.evaluate(() => (window as unknown as { drawn: string[] }).drawn);
  expect(drawn.length).toBeGreaterThan(24);
  expect(drawn.join()).not.toContain("Lobster");
  release();
});

test("an empty square can be moved, and is described as one", async ({ page }) => {
  await openBingo(page);
  await typeIn(page, 1, "Only text");
  await page.keyboard.press("Escape");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  const hint = page.locator("#bingo-hint");
  await expect(hint).toHaveText("Moving an empty square. Choose a square to swap it with.");
  await expect(button(page, "Put in ideas")).toBeHidden();
  for (let row = 0; row < 6; row += 1) await page.keyboard.press("ArrowDown");
  await expect(square(page, 22)).toBeFocused();
  await page.keyboard.press("Home");
  for (let row = 0; row < 4; row += 1) await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Space");
  expect((await shown(page)).slice(0, 2)).toEqual(["", "Only text"]);
});
