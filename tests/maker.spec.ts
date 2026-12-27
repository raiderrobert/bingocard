import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import {
  addList, cardTitle, edit, fillCard, guard, ideas, openBingo, play, savedCard, savedTitles, shown, square, squareField, status,
  stubClipboard, titleField, typeIn, words,
} from "./helpers";
import { readImage } from "./read-image";

const full = [...words.slice(0, 12), "Free space", ...words.slice(12)];
const long = "A much longer square about somebody promising the meeting will only take five minutes and then sharing another slide";

test("a card survives a share round trip into a clean browser, and nothing leaves the page", async ({ page, browser }, testInfo) => {
  const copied = await stubClipboard(page);
  const requests = await openBingo(page);
  await titleField(page).fill("Rainy day bingo ☔ 雨の日");
  await fillCard(page, ["<img src=x onerror=alert(1)>", "👩‍👩‍👧‍👦 يوم", ...words.slice(2)]);
  await typeIn(page, 13, "Tea break");
  await page.locator("#bingo-add").fill("Private idea");
  await page.locator("#bingo-add").press("Enter");
  await play(page);
  await square(page, 1).click();
  await page.getByRole("button", { name: "Copy share link" }).click();
  await expect(status(page)).toHaveText("Link copied.");
  const url = await copied();
  expect(new URL(url).pathname).toBe("/bingo/");
  const expected = await shown(page);
  expect(expected[0]).toBe("<img src=x onerror=alert(1)>");

  const clean = await browser.newContext({ viewport: page.viewportSize()! });
  const received = await guard(clean);
  const other = await clean.newPage();
  await other.goto(url);
  await expect(cardTitle(other)).toHaveText("Rainy day bingo ☔ 雨の日");
  expect(await shown(other)).toEqual(expected);
  await expect(other.locator("#bingo img")).toHaveCount(0);
  await expect(square(other, 1)).toHaveAttribute("aria-pressed", "false");
  await expect(square(other, 13)).toHaveAttribute("aria-pressed", "true");
  await expect(other.locator("#bingo-tray")).toBeHidden();
  await other.screenshot({ path: testInfo.outputPath("shared.png"), fullPage: true });

  const payload = url.split("#")[1].slice(0, 40);
  for (const line of [...requests, ...received]) {
    expect(line).not.toContain(payload);
    expect(line).not.toContain("Rainy");
    expect(line).toMatch(/^(http:\/\/127\.0\.0\.1:\d+\/bingo\/|blob:|data:)/);
  }
  await clean.close();
});

test("the page refuses requests and scripts from other sites", async ({ page }) => {
  await openBingo(page);
  const outcome = await page.evaluate(async () => {
    const sent = await fetch("https://example.com/collect", { mode: "no-cors" }).then(() => "sent", () => "blocked");
    const script = await new Promise<string>((resolve) => {
      document.addEventListener("securitypolicyviolation", (event) => {
        if (event.blockedURI.includes("cloudflareinsights")) resolve(event.effectiveDirective);
      });
      const tag = document.createElement("script");
      tag.src = "https://static.cloudflareinsights.com/beacon.min.js";
      document.head.append(tag);
    });
    return { sent, script };
  });
  expect(outcome).toEqual({ sent: "blocked", script: "script-src-elem" });
});

test("opening and copying a shared card keeps the visitor's own card and the original", async ({ page }) => {
  const copied = await stubClipboard(page);
  await openBingo(page);
  await titleField(page).fill("Shared card");
  await fillCard(page, words);
  await page.getByRole("button", { name: "Copy share link" }).click();
  await expect(status(page)).toHaveText("Link copied.");
  const url = await copied();
  await page.getByRole("button", { name: "New card" }).click();
  await titleField(page).fill("My own work");

  await page.goto("about:blank");
  await page.goto(url);
  await expect(cardTitle(page)).toHaveText("Shared card");
  await square(page, 1).click();
  await page.reload();
  await expect(square(page, 1)).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Make my own copy" }).click();
  expect(new URL(page.url()).hash).toBe("");
  await titleField(page).fill("Changed copy");
  await expect(savedTitles(page)).toHaveText(["Changed copy", "My own work", "Shared card"]);
  await page.goBack();
  await expect(cardTitle(page)).toHaveText("Shared card");
  expect(await shown(page)).toEqual(full);

  await page.getByRole("link", { name: "Go to my cards" }).click();
  await expect(cardTitle(page)).toHaveText("Changed copy");
  await savedCard(page, "My own work").click();
  await expect(cardTitle(page)).toHaveText("My own work");
});

test("marks travel only when asked, and clearing them can be undone", async ({ page }) => {
  const copied = await stubClipboard(page);
  await openBingo(page);
  await play(page);
  await expect(page.getByLabel("Include my marks in the link")).toBeHidden();
  await square(page, 2).click();
  await page.getByLabel("Include my marks in the link").check();
  await page.getByRole("button", { name: "Copy share link" }).click();
  await expect(status(page)).toHaveText("Link copied, with your marks.");
  const url = await copied();
  await page.getByRole("button", { name: "Clear marks" }).click();
  await expect(square(page, 2)).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(square(page, 2)).toHaveAttribute("aria-pressed", "true");
  await page.goto("about:blank");
  await page.goto(url);
  await expect(square(page, 2)).toHaveAttribute("aria-pressed", "true");
});

test("a damaged link says so and shows the visitor's own card", async ({ page }) => {
  await openBingo(page);
  await titleField(page).fill("Still here");
  for (const hash of ["#card=1.W10", "#card=1.<script>alert(1)</script>", "#card=9.abc"]) {
    await page.goto("about:blank");
    await page.goto(`/bingo/${hash}`);
    await expect(page.locator("#bingo-alert")).toContainText("incomplete or damaged");
    await expect(cardTitle(page)).toHaveText("Still here");
    expect(new URL(page.url()).hash).toBe("");
  }
});

test("a blocked clipboard leaves the link selected and ready to copy", async ({ page }) => {
  await stubClipboard(page, false);
  await openBingo(page);
  await page.getByRole("button", { name: "Copy share link" }).click();
  const link = page.locator("#bingo-link");
  await expect(link).toBeFocused();
  await expect(link).toHaveValue(/\/bingo\/#card=1\./);
  expect(await link.evaluate((input: HTMLInputElement) => input.selectionEnd! - input.selectionStart!)).toBeGreaterThan(100);
  await expect(status(page)).toContainText("blocked copying");
});

test("lists explain mistakes without changing anything, and a fill can be undone", async ({ page }) => {
  await openBingo(page);
  await fillCard(page, ["Before"]);
  await expect(status(page)).toHaveText("Filled 1 square. 23 still empty.");
  const error = page.locator("#bingo-add-error");
  await addList(page, ["Fine", "x".repeat(121)]);
  await expect(error).toContainText("Item 2 is 121 characters");
  await addList(page, Array.from({ length: 201 }, (_, index) => `Line ${index}`));
  await expect(error).toContainText("201 lines and there is room for 200");
  await expect(ideas(page)).toHaveCount(0);
  await addList(page, words);
  await expect(error).toBeEmpty();
  await expect(ideas(page)).toHaveText(words);
  await page.getByRole("button", { name: "Fill empty squares" }).click();
  expect(await shown(page)).toEqual(["Before", ...words.slice(0, 11), "Free space", ...words.slice(11, 23)]);
  await expect(ideas(page)).toHaveText(["Neutral item 24"]);
  await page.getByRole("button", { name: "Undo" }).click();
  expect((await shown(page)).filter(Boolean)).toEqual(["Before", "Free space"]);
  await expect(ideas(page)).toHaveText(words);
});

test("the center can be free or ordinary, with both wordings kept", async ({ page }) => {
  await openBingo(page);
  const free = page.getByRole("button", { name: "Free space", exact: true });
  await free.click();
  await expect(free).toHaveAttribute("aria-pressed", "false");
  await typeIn(page, 13, "Ordinary center");
  await free.click();
  await typeIn(page, 13, "Tea break");
  await expect(square(page, 13)).toContainText("Tea break");
  await free.click();
  await expect(square(page, 13)).toContainText("Ordinary center");
});

test("the keyboard reaches, types in and marks every square", async ({ page }) => {
  await openBingo(page);
  await square(page, 1).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(square(page, 7)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(squareField(page)).toBeFocused();
  await page.keyboard.type("Seven");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Eight");
  await page.keyboard.press("Escape");
  await expect(square(page, 8)).toBeFocused();
  await expect(squareField(page)).toHaveCount(0);
  expect((await shown(page)).slice(6, 8)).toEqual(["Seven", "Eight"]);
  await play(page);
  await square(page, 8).focus();
  await page.keyboard.press("Space");
  await expect(square(page, 8)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("End");
  await expect(square(page, 10)).toBeFocused();
});

test("the maker still works when the browser can't save", async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  });
  await openBingo(page);
  await titleField(page).fill("Unsaved");
  await expect(page.locator("#bingo-alert")).toContainText("isn't saving your card");
  await page.getByRole("button", { name: "New card" }).click();
  await expect(cardTitle(page)).toHaveText("Unsaved");
});

test("deleting a card can be undone", async ({ page }) => {
  await openBingo(page);
  await titleField(page).fill("Keep me");
  await page.getByRole("button", { name: "Delete this card" }).click();
  await expect(cardTitle(page)).toBeEmpty();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.reload();
  await expect(cardTitle(page)).toHaveText("Keep me");
});

test("long labels stay whole and readable inside their squares", async ({ page }, testInfo) => {
  await openBingo(page);
  await titleField(page).fill("Things that happen on an ordinary rainy weekend");
  await fillCard(page, [long, "Congratulations everybody", "雨".repeat(60), "👩‍👩‍👧‍👦 يوم ممطر طويل", "x".repeat(120), ...words.slice(5)]);
  await play(page);
  await square(page, 1).click();
  await page.evaluate(() => document.fonts.ready);
  const report = await page.locator(".bingo-square").evaluateAll((buttons) => buttons.map((button) => {
    const box = button.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(button.querySelector(".bingo-text")!);
    const text = range.getBoundingClientRect();
    return {
      size: parseFloat(getComputedStyle(button).fontSize),
      inside: text.left >= box.left - 0.5 && text.right <= box.right + 0.5 && text.top >= box.top && text.bottom <= box.bottom,
      touch: box.width >= 44 && box.height >= 44,
    };
  }));
  for (const entry of report) {
    expect(entry.size).toBeGreaterThanOrEqual(10);
    expect(entry).toMatchObject({ inside: true, touch: true });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: testInfo.outputPath("marking.png"), fullPage: true });
  await edit(page);
  await page.screenshot({ path: testInfo.outputPath("editing.png"), fullPage: true });
});

test("the image is high resolution and holds the title, text and marks", async ({ page }, testInfo) => {
  await openBingo(page);
  await titleField(page).fill("Rainy weekend — 雨の日 ☔");
  await fillCard(page, [long, "雨".repeat(120), "👩‍👩‍👧‍👦 يوم ممطر", "x".repeat(120), "Tea", ...words.slice(5)]);
  await play(page);
  await square(page, 1).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download image" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("rainy-weekend-雨の日.png");
  const file = testInfo.outputPath("card.png");
  await download.saveAs(file);
  const bytes = await readFile(file);
  expect(bytes.subarray(1, 4).toString()).toBe("PNG");
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([2160, 2160]);
  const seen = await readImage(page, bytes);
  expect(seen.title).toBeGreaterThan(5);
  for (const count of seen.inked) expect(count).toBeGreaterThan(5);
  expect([0, 1, 12].map((index) => seen.corners[index])).toEqual(["46,91,76", "251,248,242", "46,91,76"]);
  expect(seen.page).toBe("244,239,229");
});

test("the maker has no axe violations while editing, marking or viewing a shared card", async ({ page }, testInfo) => {
  test.slow();
  test.skip(!["desktop", "mobile"].includes(testInfo.project.name), "runs at 1440px and 390px");
  const copied = await stubClipboard(page);
  await openBingo(page);
  await titleField(page).fill("Rainy day bingo");
  await fillCard(page, words);
  const scan = async (part = "body") => (await new AxeBuilder({ page }).include(part).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze())
    .violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
  expect(await scan()).toEqual([]);
  await typeIn(page, 1, "Being typed");
  await page.getByRole("combobox", { name: "Font" }).click();
  await expect(page.getByRole("option").first()).toBeVisible();
  await page.keyboard.type("Playwrite");
  expect(await scan(".bingo-combo")).toEqual([]);
  await page.keyboard.press("Escape");
  await square(page, 1).focus();
  await page.keyboard.press("Space");
  expect(await scan()).toEqual([]);
  await page.keyboard.press("Escape");
  await play(page);
  await square(page, 1).click();
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  expect(await scan()).toEqual([]);
  await page.getByRole("button", { name: "Copy share link" }).click();
  await expect(status(page)).toHaveText("Link copied.");
  const url = await copied();
  await page.goto("about:blank");
  await page.goto(url);
  await expect(page.locator("#bingo-shared")).toBeVisible();
  expect(await scan()).toEqual([]);
  await page.getByRole("button", { name: "MCP" }).click();
  expect(await scan()).toEqual([]);
});
