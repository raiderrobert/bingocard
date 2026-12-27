import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { guard, openBingo, pasteList, shown, square, titleField, words } from "./helpers";

const full = [...words.slice(0, 12), "Free space", ...words.slice(12)];
const long = "A much longer square about somebody promising the meeting will only take five minutes and then sharing another slide";
const status = (page: Page) => page.locator("#bingo-status-text");

/** The link the page copied, read through a stub so no test needs the real clipboard. */
async function stubClipboard(page: Page, works = true): Promise<() => Promise<string>> {
  await page.addInitScript((ok) => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => {
        if (!ok) throw new DOMException("denied", "NotAllowedError");
        (window as unknown as { copied: string }).copied = text;
      } },
    });
  }, works);
  return () => page.evaluate(() => (window as unknown as { copied: string }).copied);
}

test("a card survives a share round trip into a clean browser, and nothing leaves the page", async ({ page, browser }, testInfo) => {
  const copied = await stubClipboard(page);
  const requests = await openBingo(page);
  await titleField(page).fill("Rainy day bingo ☔ 雨の日");
  await pasteList(page, ["<img src=x onerror=alert(1)>", "👩‍👩‍👧‍👦 يوم", ...words.slice(2)]);
  await square(page, 13).click();
  await page.locator("#bingo-square-input").fill("Tea break");
  await page.getByRole("button", { name: "Mark", exact: true }).click();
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
  await expect(other.locator("#bingo-card-title")).toHaveText("Rainy day bingo ☔ 雨の日");
  expect(await shown(other)).toEqual(expected);
  await expect(other.locator("#bingo img")).toHaveCount(0);
  await expect(square(other, 1)).toHaveAttribute("aria-pressed", "false");
  await expect(square(other, 13)).toHaveAttribute("aria-pressed", "true");
  await expect(other.locator("#bingo-editor")).toBeHidden();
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
  await pasteList(page, words);
  await page.getByRole("button", { name: "Copy share link" }).click();
  await expect(status(page)).toHaveText("Link copied.");
  const url = await copied();
  await page.getByRole("button", { name: "New card" }).click();
  await titleField(page).fill("My own work");

  await page.goto("about:blank");
  await page.goto(url);
  await expect(page.locator("#bingo-card-title")).toHaveText("Shared card");
  await square(page, 1).click();
  await page.reload();
  await expect(square(page, 1)).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Make my own copy" }).click();
  expect(new URL(page.url()).hash).toBe("");
  await titleField(page).fill("Changed copy");
  await expect(page.locator("#bingo-picker option")).toHaveText(["Changed copy", "My own work", "Shared card"]);
  await page.goBack();
  await expect(page.locator("#bingo-card-title")).toHaveText("Shared card");
  expect(await shown(page)).toEqual(full);

  await page.getByRole("link", { name: "Go to my cards" }).click();
  await expect(page.locator("#bingo-card-title")).toHaveText("Changed copy");
  await page.getByRole("combobox", { name: "Your cards" }).selectOption({ label: "My own work" });
  await expect(page.locator("#bingo-card-title")).toHaveText("My own work");
});

test("marks travel only when asked, and clearing them can be undone", async ({ page }) => {
  const copied = await stubClipboard(page);
  await openBingo(page);
  await page.getByRole("button", { name: "Mark", exact: true }).click();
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
    await expect(page.locator("#bingo-card-title")).toHaveText("Still here");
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

test("lists explain mistakes without changing the card, and a fill can be undone", async ({ page }) => {
  await openBingo(page);
  await pasteList(page, ["Before"]);
  await expect(status(page)).toHaveText("Filled 1 square. 23 still blank.");
  await pasteList(page, [...words, "One too many"]);
  await expect(page.locator("#bingo-list-error")).toContainText("25 lines and this card holds 24");
  await expect(page.getByLabel("One square per line")).toBeFocused();
  expect((await shown(page))[0]).toBe("Before");
  await pasteList(page, words);
  expect(await shown(page)).toEqual(full);
  await page.getByRole("button", { name: "Undo" }).click();
  expect((await shown(page)).filter(Boolean)).toEqual(["Before", "Free space"]);
});

test("the center can be free or ordinary, with both wordings kept", async ({ page }) => {
  await openBingo(page);
  const free = page.getByRole("checkbox", { name: "Free center square" });
  await free.uncheck();
  await page.locator("#bingo-square-input").fill("Ordinary center");
  await free.check();
  await page.locator("#bingo-square-input").fill("Tea break");
  await expect(square(page, 13)).toContainText("Tea break");
  await free.uncheck();
  await expect(square(page, 13)).toContainText("Ordinary center");
});

test("the keyboard reaches, edits and marks every square", async ({ page }) => {
  await openBingo(page);
  await square(page, 1).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(square(page, 7)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#bingo-square-input")).toBeFocused();
  await page.keyboard.type("Seven");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Eight");
  expect((await shown(page)).slice(6, 8)).toEqual(["Seven", "Eight"]);
  await page.getByRole("button", { name: "Mark", exact: true }).click();
  await square(page, 8).focus();
  await page.keyboard.press("Space");
  await expect(square(page, 8)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("End");
  await expect(square(page, 10)).toBeFocused();
});

test("over-long text is cut at the limit and the visitor is told", async ({ page }) => {
  await openBingo(page);
  await page.locator("#bingo-square-input").fill("x".repeat(140));
  expect((await shown(page))[0]).toHaveLength(120);
  await expect(status(page)).toContainText("up to 120 characters");
});

test("the maker still works when the browser can't save", async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  });
  await openBingo(page);
  await titleField(page).fill("Unsaved");
  await expect(page.locator("#bingo-alert")).toContainText("isn't saving your card");
  await page.getByRole("button", { name: "New card" }).click();
  await expect(page.locator("#bingo-card-title")).toHaveText("Unsaved");
});

test("deleting a card can be undone", async ({ page }) => {
  await openBingo(page);
  await titleField(page).fill("Keep me");
  await page.getByRole("button", { name: "Delete this card" }).click();
  await expect(page.locator("#bingo-card-title")).toHaveText("Untitled card");
  await page.getByRole("button", { name: "Undo" }).click();
  await page.reload();
  await expect(page.locator("#bingo-card-title")).toHaveText("Keep me");
});

test("long labels stay whole and readable inside their squares", async ({ page }, testInfo) => {
  await openBingo(page);
  await titleField(page).fill("Things that happen on an ordinary rainy weekend");
  await pasteList(page, [long, "Congratulations everybody", "雨".repeat(60), "👩‍👩‍👧‍👦 يوم ممطر طويل", "x".repeat(120), ...words.slice(5)]);
  await page.getByRole("button", { name: "Mark", exact: true }).click();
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
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("editing.png"), fullPage: true });
});

test("the image is high resolution and holds the title, text and marks", async ({ page }, testInfo) => {
  await openBingo(page);
  await titleField(page).fill("Rainy weekend — 雨の日 ☔");
  await pasteList(page, [long, "雨".repeat(120), "👩‍👩‍👧‍👦 يوم ممطر", "x".repeat(120), "Tea", ...words.slice(5)]);
  await page.getByRole("button", { name: "Mark", exact: true }).click();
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
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  expect(width).toBe(2000);
  expect(height).toBeGreaterThan(2000);

  // Read the picture back: marked squares are green, and every square and the title have ink.
  const seen = await page.evaluate(async ([data, imageHeight]) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: 2000, height: imageHeight });
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const top = (imageHeight as number) - 1900;
    const colors = (x: number, y: number, w: number, h: number) => {
      const pixels = ctx.getImageData(x, y, w, h).data;
      const found = new Set<string>();
      for (let index = 0; index < pixels.length; index += 4) found.add(`${pixels[index]},${pixels[index + 1]},${pixels[index + 2]}`);
      return found.size;
    };
    const corner = (index: number) => [...ctx.getImageData(110 + (index % 5) * 360, top + 10 + Math.floor(index / 5) * 360, 1, 1).data].slice(0, 3);
    return {
      title: colors(100, 100, 1800, top - 156),
      inked: Array.from({ length: 25 }, (_, index) => colors(124 + (index % 5) * 360, top + 24 + Math.floor(index / 5) * 360, 312, 312)),
      corners: [0, 1, 12].map(corner),
    };
  }, [bytes.toString("base64"), height] as const);
  expect(seen.title).toBeGreaterThan(5);
  for (const count of seen.inked) expect(count).toBeGreaterThan(5);
  expect(seen.corners).toEqual([[46, 91, 76], [251, 248, 242], [46, 91, 76]]);
});

test("the maker has no axe violations while editing, marking or viewing a shared card", async ({ page }, testInfo) => {
  test.skip(!["desktop", "mobile"].includes(testInfo.project.name), "runs at 1440px and 390px");
  const copied = await stubClipboard(page);
  await openBingo(page);
  await titleField(page).fill("Rainy day bingo");
  await pasteList(page, words);
  const scan = async () => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze())
    .violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
  expect(await scan()).toEqual([]);
  await page.getByRole("button", { name: "Mark", exact: true }).click();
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
});
