import { expect, test, type Page } from "@playwright/test";
import { cardTitle, edit, fillCard, openBingo, play, savedCard, square, squareField, titleField, typeIn, words } from "./helpers";

const alert = (page: Page) => page.locator("#bingo-alert");
const hashFor = (title: string, squares = [...words, "Last"]) =>
  `#card=1.${Buffer.from(JSON.stringify([title, 0, squares])).toString("base64url")}`;

/** Makes every later save fail, as a full or blocked storage does. */
const blockSaving = (page: Page) => page.evaluate(() => {
  Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
});

test.describe("a card the browser can't save", () => {
  /** One stored card, and a second one on screen that never reached storage. */
  async function openUnsaved(page: Page): Promise<void> {
    await openBingo(page);
    await titleField(page).fill("Stored");
    await page.getByRole("button", { name: "New card" }).click();
    await blockSaving(page);
    await titleField(page).fill("Only copy");
  }

  test("isn't lost by picking another card", async ({ page }) => {
    await openUnsaved(page);
    await savedCard(page, "Stored").click();
    await expect(alert(page)).toHaveText("This browser can't save this card, so switching cards would lose it. Copy a share link first, then reload the page.");
    await expect(cardTitle(page)).toHaveText("Only copy");
    await expect(page.locator(".bingo-saved-card[aria-current]")).toContainText("Only copyNot saved");
  });

  test("isn't lost by duplicating it or making a new one", async ({ page }) => {
    await openUnsaved(page);
    await page.getByRole("button", { name: "Duplicate this card" }).click();
    await expect(alert(page)).toContainText("no room for a copy");
    await page.getByRole("button", { name: "New card" }).click();
    await expect(alert(page)).toContainText("would replace this card");
    await expect(cardTitle(page)).toHaveText("Only copy");
  });

  test("isn't lost by opening a shared, damaged or unrelated link in the same tab", async ({ page }) => {
    await openUnsaved(page);
    await page.evaluate((hash) => { location.hash = hash; }, hashFor("Shared"));
    await expect(alert(page)).toContainText("opening the shared one here would lose it");
    await expect(cardTitle(page)).toHaveText("Only copy");
    expect(new URL(page.url()).hash).toBe("");
    await page.evaluate(() => { location.hash = "#card=1.broken"; });
    await expect(alert(page)).toContainText("incomplete or damaged");
    await expect(cardTitle(page)).toHaveText("Only copy");
    await page.evaluate(() => { location.hash = "#other"; });
    await page.waitForTimeout(100);
    await expect(cardTitle(page)).toHaveText("Only copy");
  });

  test("isn't lost by copying a shared card and going back", async ({ page }) => {
    await openBingo(page, `/bingo/${hashFor("Shared")}`);
    await blockSaving(page);
    await page.getByRole("button", { name: "Make my own copy" }).click();
    await titleField(page).fill("Changed copy");
    await page.goBack();
    await expect(alert(page)).toContainText("opening the shared one here would lose it");
    await expect(cardTitle(page)).toHaveText("Changed copy");
  });

  test("doesn't trap the Back button on the shared link", async ({ page }) => {
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto("/bingo/favicon.svg");
    await openBingo(page, `/bingo/${hashFor("Shared")}`);
    await blockSaving(page);
    await page.getByRole("button", { name: "Make my own copy" }).click();
    await titleField(page).fill("Changed copy");
    const back = () => page.evaluate(() => { setTimeout(() => history.back()); });
    await back();
    await expect(alert(page)).toContainText("opening the shared one here would lose it");
    await expect(cardTitle(page)).toHaveText("Changed copy");
    await back();
    await page.waitForURL("**/favicon.svg", { timeout: 5000 });
  });

  test("can be brought back after deleting it", async ({ page }) => {
    await openUnsaved(page);
    await page.getByRole("button", { name: "Delete this card" }).click();
    await expect(cardTitle(page)).toHaveText("Stored");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(cardTitle(page)).toHaveText("Only copy");
  });

  test("isn't replaced by an older copy saved in another tab", async ({ page, context }) => {
    await openBingo(page);
    await titleField(page).fill("Both tabs");
    const other = await context.newPage();
    await openBingo(other);
    await blockSaving(page);
    await titleField(page).fill("Only copy");
    await titleField(other).fill("Other tab");
    await page.waitForTimeout(200);
    await expect(cardTitle(page)).toHaveText("Only copy");
  });

  test("makes the browser ask before closing the page, and a saved one doesn't", async ({ page }) => {
    const asks = () => page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
    await openBingo(page);
    await titleField(page).fill("Stored");
    expect(await asks()).toBe(false);
    await blockSaving(page);
    await titleField(page).fill("Only copy");
    expect(await asks()).toBe(true);
  });
});

test("a stored card can still be left when saving is blocked", async ({ page }) => {
  await openBingo(page);
  await titleField(page).fill("First");
  await page.getByRole("button", { name: "New card" }).click();
  await titleField(page).fill("Second");
  await blockSaving(page);
  await savedCard(page, "First").click();
  await expect(cardTitle(page)).toHaveText("First");
});

test("two tabs on one shared card keep each other's marks", async ({ page, context }) => {
  const path = `/bingo/${hashFor("Shared")}`;
  await openBingo(page, path);
  const other = await context.newPage();
  await openBingo(other, path);
  await square(page, 1).click();
  await expect(square(other, 1)).toHaveAttribute("aria-pressed", "true");
  await square(other, 2).click();
  await expect(square(page, 2)).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  for (const number of [1, 2]) await expect(square(page, number)).toHaveAttribute("aria-pressed", "true");
});

test("deleting while playing leaves a usable card and keeps focus on the page", async ({ page }) => {
  await openBingo(page);
  await titleField(page).fill("First");
  await page.getByRole("button", { name: "New card" }).click();
  await titleField(page).fill("Second");
  await play(page);
  await page.getByRole("button", { name: "Delete this card" }).click();
  await expect(cardTitle(page)).toHaveText("First");
  await expect(square(page, 1)).toBeFocused();
  await page.getByRole("button", { name: "Delete this card" }).click();
  await expect(cardTitle(page)).toBeEmpty();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(square(page, 1)).toBeFocused();
});

test("the selection and focus rings stand out on marked and unmarked squares", async ({ page }) => {
  await openBingo(page);
  await fillCard(page, words);
  /** The best contrast any ring color has with the square's own color. */
  const ring = (number: number) => square(page, number).evaluate((button) => {
    const light = (color: string) => {
      const [r, g, b] = color.match(/[\d.]+/g)!.slice(0, 3).map((part) => {
        const value = Number(part) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
      return (high + 0.05) / (low + 0.05);
    };
    const style = getComputedStyle(button);
    const rings = [style.outlineColor, ...(style.boxShadow.match(/rgb\([^)]*\)/g) ?? [])];
    return {
      width: style.outlineStyle === "solid" ? parseFloat(style.outlineWidth) : 0,
      contrast: Math.max(...rings.map((color) => contrast(color, style.backgroundColor))),
    };
  });
  for (const number of [1, 13]) {
    await square(page, number).click();
    await page.mouse.move(0, 0);
    await expect(squareField(page)).toBeFocused();
    const selected = await ring(number);
    expect(selected.width).toBeGreaterThanOrEqual(2);
    expect(selected.contrast).toBeGreaterThanOrEqual(3);
    await page.keyboard.press("Escape");
    await square(page, number).focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    await expect(square(page, number)).toBeFocused();
    const focused = await ring(number);
    expect(focused.width).toBeGreaterThanOrEqual(2);
    expect(focused.contrast).toBeGreaterThanOrEqual(3);
  }
});

const ordinary = [
  "Shakespeare retires", "Employee allows it", "The center of the country", "A long workweek ends", "Someone retires early",
  "Employee of the month", "Country music plays", "Shakespeare is quoted", "Center stage", "The boss allows a day off",
];

/**
 * The longest words don't fit the narrowest squares at the smallest size, and may split there.
 * Browsers without a hyphenation dictionary would hide a split, so the style is checked too.
 */
test("ordinary words stay whole on the card and in the image", async ({ page }) => {
  await page.addInitScript(() => {
    const drawn: string[] = [];
    Object.assign(window, { drawn });
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
      drawn.push(text);
      fillText.call(this, text, x, y);
    };
  });
  await openBingo(page);
  const { width } = page.viewportSize()!;
  const labels = [
    ...ordinary.filter((label) => width >= 390 || !label.includes("Shakespeare")),
    ...(width >= 768 ? ["Congratulations everybody"] : []),
  ];
  await fillCard(page, labels);
  await page.evaluate(() => document.fonts.ready);
  const split = await page.locator(".bingo-text").evaluateAll((labels) => labels.flatMap((label) => {
    const node = label.firstChild;
    if (!node) return [];
    return [...node.textContent!.matchAll(/\S+/g)].filter((word) => {
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      return new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1;
    }).map((word) => word[0]);
  }));
  expect(split).toEqual([]);
  await expect(page.locator(".bingo-text").first()).toHaveCSS("hyphens", "manual");

  await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download image" }).click()]);
  const drawn = await page.evaluate(() => (window as unknown as { drawn: string[] }).drawn);
  for (const label of labels) expect(drawn.join(" ")).toContain(label);
});

/** Square 1 is drawn first, and the free center's line and check come after it. Only checks are drawn in paper. */
test("long text stays clear of the check in the image", async ({ page }) => {
  await page.addInitScript(() => {
    const bottoms: number[] = [];
    const checks: number[] = [];
    Object.assign(window, { bottoms, checks });
    const { fillText, moveTo, lineTo } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
      bottoms.push(y + this.measureText(text).actualBoundingBoxDescent);
      fillText.call(this, text, x, y);
    };
    CanvasRenderingContext2D.prototype.moveTo = function (x, y) {
      if (this.strokeStyle === "#f4efe5") checks.push(y - this.lineWidth / 2);
      moveTo.call(this, x, y);
    };
    CanvasRenderingContext2D.prototype.lineTo = function (x, y) {
      if (this.strokeStyle === "#f4efe5") checks.push(y - this.lineWidth / 2);
      lineTo.call(this, x, y);
    };
  });
  await openBingo(page);
  const long = [
    "A much longer square about somebody promising the meeting will only take five minutes and then sharing another slide",
    "雨".repeat(120),
    "x".repeat(120),
    "gypsy jumpy ".repeat(10).trim(),
  ];
  for (const text of long) {
    await typeIn(page, 1, text);
    await play(page);
    if ((await square(page, 1).getAttribute("aria-pressed")) === "false") await square(page, 1).click();
    await page.evaluate(() => {
      const seen = window as unknown as { bottoms: number[]; checks: number[] };
      seen.bottoms.length = seen.checks.length = 0;
    });
    await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download image" }).click()]);
    const { text: bottom, check } = await page.evaluate(() => {
      const seen = window as unknown as { bottoms: number[]; checks: number[] };
      return { text: Math.max(...seen.bottoms.slice(0, -1)), check: Math.min(...seen.checks.slice(0, 3)) };
    });
    expect(bottom).toBeLessThan(check);
    await edit(page);
  }
});
