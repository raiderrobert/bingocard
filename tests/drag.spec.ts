import { expect, test, type Locator, type Page } from "@playwright/test";
import { addList, cardTitle, edit, fillCard as fill, ideas, openBingo, play, shown, square, squareField, status, titleField, typeIn, words } from "./helpers";

const full = [...words.slice(0, 12), "Free space", ...words.slice(12)];
const tray = (page: Page) => page.locator("#bingo-tray");
const hint = (page: Page) => page.locator("#bingo-hint");
const ghost = (page: Page) => page.locator(".bingo-ghost");
const undo = (page: Page) => page.getByRole("button", { name: "Undo" }).click();

/** A full card at the top of the screen. */
async function fillCard(page: Page, items: string[]): Promise<void> {
  await fill(page, items);
  await page.evaluate(() => scrollTo(0, 0));
}

async function middle(target: Locator): Promise<{ x: number; y: number }> {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Scrolls so that both ends of a drag are on screen where they fit. */
async function show(page: Page, low: Locator): Promise<void> {
  await low.evaluate((element) => element.scrollIntoView({ block: "end" }));
  await page.waitForTimeout(50);
}

async function mouseDrag(page: Page, from: Locator, to: Locator): Promise<void> {
  await from.scrollIntoViewIfNeeded();
  const [start, end] = [await middle(from), await middle(to)];
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 10, start.y + 4);
  await page.mouse.move(end.x, end.y, { steps: 6 });
  await page.mouse.up();
}

/** Real touch input, sent the way the browser gets it from a screen. */
async function finger(page: Page) {
  const client = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", points: { x: number; y: number }[]) =>
    client.send("Input.dispatchTouchEvent", { type, touchPoints: points });
  return {
    down: (at: { x: number; y: number }) => send("touchStart", [at]),
    move: (at: { x: number; y: number }) => send("touchMove", [at]),
    up: () => send("touchEnd", []),
  };
}

test.describe("dragging with a mouse", () => {
  test("swaps squares, and marks move with their text", async ({ page }) => {
    await openBingo(page);
    await fillCard(page, words);
    await play(page);
    await square(page, 1).click();
    await edit(page);
    await mouseDrag(page, square(page, 1), square(page, 9));
    const swapped = [...full];
    [swapped[0], swapped[8]] = [swapped[8], swapped[0]];
    expect(await shown(page)).toEqual(swapped);
    await expect(square(page, 9)).toHaveAttribute("data-marked", "");
    await expect(square(page, 1)).not.toHaveAttribute("data-marked", "");
    await expect(status(page)).toHaveText("Swapped.");
    await expect(squareField(page)).toHaveCount(0);
    await expect(ghost(page)).toHaveCount(0);
    await undo(page);
    expect(await shown(page)).toEqual(full);
    await expect(square(page, 1)).toHaveAttribute("data-marked", "");
    await page.reload();
    expect(await shown(page)).toEqual(full);
  });

  test("moves text between the card and the tray", async ({ page }) => {
    await openBingo(page);
    await fillCard(page, words);
    await addList(page, ["Fresh idea"]);
    await show(page, tray(page));
    await mouseDrag(page, ideas(page).first(), square(page, 24));
    await expect(square(page, 24)).toContainText("Fresh idea");
    await expect(ideas(page)).toHaveText(["Neutral item 23"]);
    await undo(page);
    await expect(ideas(page)).toHaveText(["Fresh idea"]);
    await show(page, tray(page));
    await mouseDrag(page, square(page, 25), tray(page));
    expect((await shown(page))[24]).toBe("");
    await expect(ideas(page)).toHaveText(["Neutral item 24", "Fresh idea"]);
    await page.reload();
    await expect(ideas(page)).toHaveText(["Neutral item 24", "Fresh idea"]);
  });

  test("leaves the free center alone until it's an ordinary square", async ({ page }) => {
    await openBingo(page);
    await fillCard(page, words);
    await mouseDrag(page, square(page, 13), square(page, 14));
    await mouseDrag(page, square(page, 14), square(page, 13));
    expect(await shown(page)).toEqual(full);
    await page.getByRole("button", { name: "Free space", exact: true }).click();
    await mouseDrag(page, square(page, 14), square(page, 13));
    expect((await shown(page)).slice(12, 14)).toEqual(["Neutral item 13", ""]);
  });

  test("can be cancelled, and doesn't happen while playing or typing", async ({ page }) => {
    await openBingo(page);
    await fillCard(page, words);
    const [start, end] = [await middle(square(page, 1)), await middle(square(page, 3))];
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await expect(ghost(page)).toBeVisible();
    await expect(square(page, 3)).toHaveAttribute("data-over", "");
    await page.keyboard.press("Escape");
    await expect(ghost(page)).toHaveCount(0);
    await page.mouse.up();
    await typeIn(page, 1, "Being typed");
    await mouseDrag(page, square(page, 1), square(page, 3));
    await play(page);
    await mouseDrag(page, square(page, 1), square(page, 3));
    expect(await shown(page)).toEqual(["Being typed", ...full.slice(1)]);
  });
});

test.describe("dragging with a finger", () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!["mobile", "narrow"].includes(testInfo.project.name), "needs a touch screen");
  });

  test("a short press lifts a square, and the page stays still", async ({ page }) => {
    await openBingo(page);
    await fillCard(page, words);
    await page.evaluate(() => scrollTo(0, 60));
    const touch = await finger(page);
    const [start, end] = [await middle(square(page, 2)), await middle(square(page, 14))];
    await touch.down(start);
    await expect(ghost(page)).toBeVisible();
    for (let step = 1; step <= 6; step += 1) {
      await touch.move({ x: start.x + ((end.x - start.x) * step) / 6, y: start.y + ((end.y - start.y) * step) / 6 });
    }
    await expect(square(page, 14)).toHaveAttribute("data-over", "");
    await touch.up();
    const swapped = [...full];
    [swapped[1], swapped[13]] = [swapped[13], swapped[1]];
    await expect.poll(() => shown(page)).toEqual(swapped);
    expect(await page.evaluate(() => scrollY)).toBe(60);
    await expect(squareField(page)).toHaveCount(0);
  });

  test("a swipe scrolls instead", async ({ page }) => {
    await openBingo(page);
    await fillCard(page, words);
    await page.evaluate(() => scrollTo(0, 0));
    const touch = await finger(page);
    const start = await middle(square(page, 17));
    await touch.down(start);
    for (let step = 1; step <= 10; step += 1) await touch.move({ x: start.x, y: start.y - step * 25 });
    await touch.up();
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
    expect(await shown(page)).toEqual(full);
    await expect(ghost(page)).toHaveCount(0);
  });

  test("an idea reaches a square that starts off screen", async ({ page }) => {
    await openBingo(page);
    await fillCard(page, words);
    await addList(page, ["Fresh idea"]);
    await ideas(page).first().evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.evaluate(() => scrollBy(0, 200));
    expect((await square(page, 1).boundingBox())!.y).toBeLessThan(0);
    const touch = await finger(page);
    const start = await middle(ideas(page).first());
    await touch.down(start);
    await expect(ghost(page)).toBeVisible();
    await touch.move({ x: start.x, y: start.y - 40 });
    await touch.move({ x: start.x, y: 10 });
    await expect.poll(async () => (await square(page, 1).boundingBox())!.y).toBeGreaterThan(20);
    await touch.move(await middle(square(page, 1)));
    await touch.move(await middle(square(page, 1)));
    await expect(square(page, 1)).toHaveAttribute("data-over", "");
    await touch.up();
    await expect(square(page, 1)).toContainText("Fresh idea");
    await expect(ideas(page)).toHaveText(["Neutral item 1"]);
  });

  test("a tap types in a square, and a tap marks it while playing", async ({ page }) => {
    await openBingo(page);
    await square(page, 3).tap();
    await expect(squareField(page)).toBeFocused();
    await page.keyboard.type("Tapped");
    await play(page);
    await square(page, 3).tap();
    await expect(square(page, 3)).toHaveAttribute("aria-pressed", "true");
    await expect(square(page, 3)).toContainText("Tapped");
  });
});

test("a pen drags as a mouse does", async ({ page }) => {
  await openBingo(page);
  await fillCard(page, words);
  const client = await page.context().newCDPSession(page);
  const [start, end] = [await middle(square(page, 1)), await middle(square(page, 5))];
  const send = (type: "mousePressed" | "mouseMoved" | "mouseReleased", at: { x: number; y: number }, down = true) =>
    client.send("Input.dispatchMouseEvent", { type, ...at, button: "left", buttons: down ? 1 : 0, clickCount: 1, pointerType: "pen" });
  await client.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...start, pointerType: "pen" });
  await send("mousePressed", start);
  await send("mouseMoved", { x: start.x + 12, y: start.y });
  await send("mouseMoved", end);
  await send("mouseReleased", end, false);
  const now = await shown(page);
  expect([now[0], now[4]]).toEqual([full[4], full[0]]);
});

test.describe("moving without dragging", () => {
  test("the keyboard picks up, moves, drops and cancels", async ({ page }) => {
    await openBingo(page);
    await fillCard(page, words);
    await square(page, 1).focus();
    await page.keyboard.press("Space");
    await expect(hint(page)).toContainText("Moving “Neutral item 1”. Choose a square");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Space");
    let now = await shown(page);
    expect([now[0], now[6]]).toEqual(["Neutral item 7", "Neutral item 1"]);
    await expect(status(page)).toHaveText("Swapped.");
    await expect(square(page, 7)).toBeFocused();

    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Escape");
    await expect(status(page)).toHaveText("Put back.");
    await expect(square(page, 7)).toBeFocused();
    expect(await shown(page)).toEqual(now);

    await page.keyboard.press("Space");
    for (let row = 0; row < 4; row += 1) await page.keyboard.press("ArrowDown");
    await expect(tray(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(ideas(page)).toHaveText(["Neutral item 1"]);

    await ideas(page).first().focus();
    await page.keyboard.press("Enter");
    await expect(hint(page)).toContainText("Moving “Neutral item 1”");
    await expect(square(page, 22)).toBeFocused();
    await page.keyboard.press("Home");
    await page.keyboard.press("Enter");
    now = await shown(page);
    expect(now[20]).toBe("Neutral item 1");
    await expect(ideas(page)).toHaveText(["Neutral item 20"]);
  });

  test("buttons and clicks do the same", async ({ page }) => {
    await openBingo(page);
    await fillCard(page, words);
    await square(page, 2).click();
    await page.getByRole("button", { name: "Move square" }).click();
    await square(page, 4).click();
    let now = await shown(page);
    expect([now[1], now[3]]).toEqual(["Neutral item 4", "Neutral item 2"]);
    await page.getByRole("button", { name: "Move square" }).click();
    await page.getByRole("button", { name: "Put in ideas" }).click();
    await expect(ideas(page)).toHaveText(["Neutral item 2"]);
    await ideas(page).first().click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await ideas(page).first().click();
    await square(page, 1).click();
    now = await shown(page);
    expect([now[0], now[3]]).toEqual(["Neutral item 2", ""]);
    await ideas(page).first().click();
    await page.getByRole("button", { name: "Delete idea" }).click();
    await expect(ideas(page)).toHaveCount(0);
    await undo(page);
    await expect(ideas(page)).toHaveText(["Neutral item 1"]);
  });

  test("the free center can't be picked up or replaced", async ({ page }) => {
    await openBingo(page);
    await fillCard(page, words);
    await square(page, 13).focus();
    await page.keyboard.press("Space");
    await expect(status(page)).toContainText("stays where it is");
    await square(page, 12).focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Space");
    await expect(status(page)).toContainText("stays where it is");
    expect(await shown(page)).toEqual(full);
  });
});

test.describe("typing on the card", () => {
  const caret = (page: Page) => page.evaluate(() => getSelection()!.focusOffset);

  test("keeps the caret in place, resizes the text and moves on with Enter", async ({ page }) => {
    await openBingo(page);
    await titleField(page).click();
    await page.keyboard.type("Rainy bingo");
    for (let index = 0; index < 5; index += 1) await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("day ");
    await expect(cardTitle(page)).toHaveText("Rainy day bingo");
    expect(await caret(page)).toBe(10);
    await page.keyboard.press("Enter");
    await expect(square(page, 1)).toHaveAttribute("data-editing", "");
    await page.keyboard.type("Tea");
    const size = () => square(page, 1).evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
    const large = await size();
    await page.keyboard.press("Home");
    await page.keyboard.type("Somebody mentions the weather and then pours out a cup of ");
    expect(await caret(page)).toBe(58);
    expect(await size()).toBeLessThan(large);
    await page.keyboard.press("Enter");
    await page.keyboard.type("Two");
    await page.keyboard.press("Shift+Enter");
    await expect(square(page, 1)).toHaveAttribute("data-editing", "");
    await page.keyboard.press("Escape");
    expect((await shown(page)).slice(0, 2)).toEqual(["Somebody mentions the weather and then pours out a cup of Tea", "Two"]);
  });

  test("Enter skips the free center", async ({ page }) => {
    await openBingo(page);
    await square(page, 12).click();
    await page.keyboard.press("Enter");
    await expect(square(page, 14)).toHaveAttribute("data-editing", "");
  });

  test("pastes plain text and holds to the limits", async ({ page }) => {
    await openBingo(page);
    await square(page, 1).click();
    await page.keyboard.type("AB");
    await page.keyboard.press("ArrowLeft");
    const pasteIn = (text: string) => squareField(page).evaluate((element, value) => {
      const data = new DataTransfer();
      data.setData("text/plain", value);
      data.setData("text/html", `<b>${value}</b><img src=x>`);
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, text);
    await pasteIn("one\n two\u202e ");
    await expect(squareField(page)).toHaveText("Aone two B");
    expect(await caret(page)).toBe(9);
    expect(await squareField(page).evaluate((element) => element.children.length)).toBe(0);
    await pasteIn("x".repeat(200));
    expect((await shown(page))[0]).toHaveLength(120);
    expect((await shown(page))[0]).toMatch(/^Aone two x+B$/);
    await expect(status(page)).toContainText("up to 120 characters");
    await page.keyboard.type("y");
    expect((await shown(page))[0]).not.toContain("y");
    await titleField(page).fill("t".repeat(90));
    await expect(cardTitle(page)).toHaveText("t".repeat(80));
    await expect(status(page)).toContainText("up to 80 characters");
  });

  test("a change in another tab arrives without moving the caret", async ({ page, context }) => {
    await openBingo(page);
    await fillCard(page, words);
    const other = await context.newPage();
    await openBingo(other);
    await square(other, 1).click();
    await other.keyboard.press("Home");
    await other.keyboard.press("ArrowRight");
    await typeIn(page, 5, "From the first tab");
    await expect(square(other, 5)).toContainText("From the first tab");
    expect(await caret(other)).toBe(1);
    await other.keyboard.type("-");
    await expect(square(page, 1)).toContainText("N-eutral item 1");
    expect((await shown(page))[4]).toBe("From the first tab");
  });
});

test("shuffling keeps every square and can be undone", async ({ page }) => {
  await openBingo(page);
  await fillCard(page, words);
  await page.getByRole("button", { name: "Shuffle" }).click();
  const mixed = await shown(page);
  expect(mixed).not.toEqual(full);
  expect(mixed[12]).toBe("Free space");
  expect([...mixed].sort()).toEqual([...full].sort());
  await undo(page);
  expect(await shown(page)).toEqual(full);
});
