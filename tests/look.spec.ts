import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { cardTitle, fillCard, guard, openBingo, play, restPointer, shown, square, status, stubClipboard, stubFonts, titleField, typeIn, words } from "./helpers";
import { readImage } from "./read-image";

const combo = (page: Page) => page.getByRole("combobox", { name: "Font" });
const fontStatus = (page: Page) => page.locator("#bingo-font-status");
const face = (page: Page) => square(page, 1).evaluate((element) => getComputedStyle(element).fontFamily.split(",")[0].replaceAll('"', ""));

async function pickFont(page: Page, name: string): Promise<void> {
  await combo(page).click();
  await combo(page).fill(name);
  await page.getByRole("option", { name, exact: true }).click();
}

async function download(page: Page, path: string): Promise<Buffer> {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download image" }).click()]);
  await file.saveAs(path);
  return readFile(path);
}

async function copyLink(page: Page, copied: () => Promise<string>): Promise<string> {
  await page.getByRole("button", { name: "Copy share link" }).click();
  await expect(status(page)).toContainText("Link copied");
  return copied();
}

test("the card stays on screen beside the panel, and nothing is hidden on phones", async ({ page }) => {
  await openBingo(page);
  if (page.viewportSize()!.width >= 1024) await page.setViewportSize({ width: 1024, height: 768 });
  const [card, panel, tray] = await Promise.all(["#bingo-card", "#bingo-panel", "#bingo-tray"].map(async (id) => (await page.locator(id).boundingBox())!));
  expect(card.x).toBeGreaterThanOrEqual(0);
  if (page.viewportSize()!.width >= 1024) {
    expect(card.x + card.width).toBeLessThanOrEqual(panel.x);
    expect(card.width).toBeGreaterThan(560);
    expect(panel.x + panel.width).toBeLessThanOrEqual(1024);
    expect(panel.y).toBeLessThan(200);
  } else expect(panel.y).toBeGreaterThan(tray.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  const outside = await page.locator("#bingo-tray").evaluate((box) => [...box.querySelectorAll("*")].filter((element) => element.getBoundingClientRect().right > box.getBoundingClientRect().right).length);
  expect(outside).toBe(0);
  for (const name of ["Edit", "Play", "BINGO header", "Free space", "Shuffle", "Download image", "Copy share link", "MCP"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  }
});

test("color sets apply at once, can be undone and travel with the link and image", async ({ page, browser }, testInfo) => {
  const copied = await stubClipboard(page);
  await openBingo(page);
  await titleField(page).fill("Colorful");
  await fillCard(page, words);
  const background = () => square(page, 1).evaluate((element) => {
    element.getAnimations().forEach((animation) => animation.finish());
    return getComputedStyle(element).backgroundColor;
  });
  await expect(page.locator(".bingo-set")).toHaveCount(8);
  await expect(page.getByRole("button", { name: "Paper and green" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Forest" }).click();
  await restPointer(page);
  expect(await background()).toBe("rgb(31, 58, 49)");
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await background()).toBe("rgb(251, 248, 242)");
  await page.getByRole("button", { name: "Forest" }).click();
  await page.getByRole("button", { name: "BINGO header" }).click();
  await expect(page.locator(".bingo-letter")).toHaveText([..."BINGO"]);
  await page.screenshot({ path: testInfo.outputPath("forest.png"), fullPage: true });

  const bytes = await download(page, testInfo.outputPath("forest-card.png"));
  const seen = await readImage(page, bytes, true);
  expect(seen).toMatchObject({ page: "31,58,49", frame: { color: "244,239,229" } });
  expect([0, 12].map((index) => seen.corners[index])).toEqual(["31,58,49", "223,189,106"]);

  const url = await copyLink(page, copied);
  const clean = await browser.newContext({ viewport: page.viewportSize()! });
  await guard(clean);
  const other = await clean.newPage();
  await other.goto(url);
  await expect(square(other, 1)).toHaveCSS("background-color", "rgb(31, 58, 49)");
  await expect(square(other, 13)).toHaveCSS("background-color", "rgb(223, 189, 106)");
  await expect(other.locator(".bingo-letter").first()).toBeVisible();
  await clean.close();
});

test("any color can be picked, one Undo takes back a whole run, and hard pairs get a warning", async ({ page }) => {
  await openBingo(page);
  await fillCard(page, words);
  const pick = (name: string, colors: string[]) => page.getByLabel(name, { exact: true }).evaluate((input: HTMLInputElement, values) => {
    for (const value of values) {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, colors);
  await pick("Marked squares", ["#ffff00", "#ffee00", "#ffe100"]);
  await restPointer(page);
  await expect(square(page, 13)).toHaveCSS("background-color", "rgb(255, 225, 0)");
  await expect(square(page, 13)).toHaveCSS("color", "rgb(30, 27, 23)");
  await expect(page.locator("#bingo-color-warning")).toBeEmpty();
  await page.getByRole("button", { name: "Undo" }).click();
  await restPointer(page);
  await expect(square(page, 13)).toHaveCSS("background-color", "rgb(46, 91, 76)");
  await pick("Text and lines", ["#cfc6b5"]);
  await expect(page.locator("#bingo-color-warning")).toContainText("hard to read");
  await expect(square(page, 1)).toHaveCSS("color", "rgb(207, 198, 181)");
  await page.reload();
  await expect(square(page, 1)).toHaveCSS("color", "rgb(207, 198, 181)");
});

test("every image size has its own shape and keeps all the text", async ({ page }, testInfo) => {
  test.slow();
  await openBingo(page);
  await titleField(page).fill("Things that happen on an ordinary rainy weekend at home");
  await fillCard(page, words);
  await page.getByRole("button", { name: "BINGO header" }).click();
  for (const [name, width, height] of [["Square", 2160, 2160], ["Instagram post", 2160, 2700], ["Story", 2160, 3840], ["Print", 2550, 3300]] as const) {
    await page.getByLabel("Image size").selectOption({ label: name });
    const bytes = await download(page, testInfo.outputPath(`${name}.png`));
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([width, height]);
    const seen = await readImage(page, bytes, true);
    expect(seen.title).toBeGreaterThan(5);
    for (const count of seen.inked) expect(count).toBeGreaterThan(5);
    expect(seen.frame.right).toBeLessThan(width);
    expect(seen.frame.bottom).toBeLessThan(height);
  }
});

test.describe("fonts", () => {
  test("the default card asks nobody else for anything, even after the list opens", async ({ page }) => {
    const requests = await openBingo(page);
    expect(requests.join("\n")).not.toContain("google");
    await titleField(page).fill("Plain");
    await combo(page).click();
    await expect(page.getByRole("option").first()).toHaveText("Source Serif and Newsreader");
    await expect(page.getByRole("option").nth(1)).toHaveText("Roboto");
    expect(await page.getByRole("option").count()).toBeGreaterThan(1900);
    expect(requests.filter((line) => !/^(http:\/\/127\.0\.0\.1:\d+\/bingo\/|blob:|data:)/.test(line))).toEqual([]);
    expect(requests.filter((line) => line.includes("google-fonts"))).toHaveLength(1);
  });

  test("a font is found by keyboard, shown on the card only, and never sees the card's text", async ({ page, browser }, testInfo) => {
    const copied = await stubClipboard(page);
    await openBingo(page);
    const fonts = await stubFonts(page.context());
    await titleField(page).fill("Secret title");
    await fillCard(page, words);
    await combo(page).focus();
    await page.keyboard.press("ArrowDown");
    await expect(combo(page)).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.type("lobster");
    await expect(page.getByRole("option").first()).toHaveText("Lobster Two");
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(`#${await combo(page).getAttribute("aria-activedescendant")}`)).toHaveText("Lobster");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(combo(page)).toHaveValue("Lobster");
    await expect.poll(() => face(page)).toBe("Lobster");
    await expect(square(page, 1)).toHaveCSS("font-weight", "400");
    expect(await cardTitle(page).evaluate((element) => getComputedStyle(element).fontFamily)).toMatch(/^"?Lobster/);
    expect(await page.locator("h1").evaluate((element) => getComputedStyle(element).fontFamily)).not.toContain("Lobster");
    expect(fonts.styles).toEqual([{ url: "https://fonts.googleapis.com/css2?family=Lobster:wght@400&display=swap", referrer: undefined }]);
    expect(fonts.files.map((file) => file.url)).toEqual(["https://fonts.gstatic.com/s/Lobster/latin.woff2"]);
    for (const { referrer } of fonts.files) expect(referrer ?? "").not.toContain("127.0.0.1");
    expect(JSON.stringify(fonts)).not.toMatch(/Secret|Neutral|text=/);

    await typeIn(page, 1, "雨の日");
    await expect.poll(() => fonts.files.length).toBe(2);

    const url = await copyLink(page, copied);
    const clean = await browser.newContext({ viewport: page.viewportSize()! });
    await guard(clean);
    const theirs = await stubFonts(clean);
    const other = await clean.newPage();
    await other.goto(url);
    await expect.poll(() => face(other)).toBe("Lobster");
    expect(theirs.styles).toHaveLength(1);
    await clean.close();

    await page.reload();
    await expect.poll(() => face(page)).toBe("Lobster");
    await page.screenshot({ path: testInfo.outputPath("font.png"), fullPage: true });
    await pickFont(page, "Source Serif and Newsreader");
    expect(await face(page)).toBe("Source Serif");
  });

  test("the image is drawn in the card's font, after it arrives", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      const drawn: string[] = [];
      Object.assign(window, { drawn });
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
        drawn.push(this.font + (document.fonts.check(this.font.split(",")[0], text) ? "" : " missing"));
        fillText.call(this, text, x, y);
      };
    });
    await openBingo(page);
    await stubFonts(page.context());
    await fillCard(page, words);
    await pickFont(page, "Lato");
    await download(page, testInfo.outputPath("lato.png"));
    const drawn = await page.evaluate(() => (window as unknown as { drawn: string[] }).drawn);
    expect(drawn.length).toBeGreaterThan(24);
    for (const font of drawn) expect(font).toMatch(/^(bold|700) \d+px "?Lato"?,(?!.* missing$)/);
  });

  for (const failing of ["styles", "files"] as const) {
    test(`a font whose ${failing} don't load leaves a working card, and can be tried again`, async ({ page }) => {
      await openBingo(page);
      const fonts = await stubFonts(page.context());
      fonts.failing = failing;
      await fillCard(page, words);
      await pickFont(page, "Lobster");
      await expect(fontStatus(page)).toContainText("Lobster couldn't be loaded, so the card is in the site's font");
      expect(await face(page)).toBe("Source Serif");
      await typeIn(page, 1, "Still works");
      await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download image" }).click()]);
      fonts.failing = null;
      await pickFont(page, "Lobster");
      await expect.poll(() => face(page)).toBe("Lobster");
      await expect(fontStatus(page)).toBeEmpty();
      expect((await shown(page))[0]).toBe("Still works");
    });
  }

  test("a link can't bring a font that isn't on the list", async ({ page }) => {
    const look = (font: string) => `#card=2.${Buffer.from(JSON.stringify(["Shared", 0, [...words, "Last"], 0, ["f4efe5", "1e1b17", "2e5b4c"], font])).toString("base64url")}`;
    const requests = await guard(page.context());
    await page.goto(`/bingo/${look("Made Up Font")}`);
    await expect(cardTitle(page)).toHaveText("Shared");
    await expect(fontStatus(page)).toHaveCount(1);
    await expect.poll(() => fontStatus(page).textContent()).toContain("isn't on the list");
    expect(await face(page)).toBe("Source Serif");
    expect(requests.join("\n")).not.toContain("googleapis");
    await page.goto("about:blank");
    await page.goto(`/bingo/${look('Inter";}*{')}`);
    await expect(page.locator("#bingo-alert")).toContainText("incomplete or damaged");
  });
});

test("the MCP instructions open, copy and close", async ({ page }) => {
  const copied = await stubClipboard(page);
  await openBingo(page);
  const opener = page.getByRole("button", { name: "MCP" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Let your AI assistant fill in a card" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Copy Claude Code command", exact: true }).click();
  expect(await copied()).toBe("claude mcp add bingo-browser -- npx -y chrome-devtools-mcp@latest --categoryExperimentalWebmcp --chromeArg=--enable-features=WebMCP");
  await expect(dialog.getByRole("status")).toHaveText("Copied.");
  await dialog.getByRole("button", { name: "Copy Codex command", exact: true }).click();
  expect(await copied()).toMatch(/^codex mcp add bingo-browser -- npx -y chrome-devtools-mcp@latest /);
  await dialog.getByRole("button", { name: "Copy Pi command", exact: true }).click();
  expect(await copied()).toBe("pi mcp add bingo-browser -- npx -y chrome-devtools-mcp@latest --categoryExperimentalWebmcp --chromeArg=--enable-features=WebMCP");
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("MCP commands wrap between flags, and a short phone can scroll to Close", async ({ page }) => {
  await stubClipboard(page, false);
  await page.setViewportSize({ width: 320, height: 480 });
  await openBingo(page);
  await page.getByRole("button", { name: "MCP" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { level: 3 })).toHaveText(["Claude Code", "Codex", "Pi"]);
  const lines = await dialog.locator("code").evaluateAll((commands) => commands.map((command) => {
    const found: string[] = [];
    const walker = document.createTreeWalker(command, NodeFilter.SHOW_TEXT);
    let bottom = -Infinity;
    while (walker.nextNode()) {
      const text = walker.currentNode;
      for (let at = 0; at < text.textContent!.length; at++) {
        const range = document.createRange();
        range.setStart(text, at);
        range.setEnd(text, at + 1);
        const box = range.getBoundingClientRect();
        if (box.width && box.top > bottom - 4) {
          found.push("");
          bottom = box.bottom;
        }
        if (found.length) found[found.length - 1] += text.textContent![at];
      }
    }
    return found.map((line) => line.trim());
  }));
  for (const command of lines) {
    expect(command.slice(-3)).toEqual(["--categoryExperimentalWebmcp", "--chromeArg=", "--enable-features=WebMCP"]);
    expect(command.slice(0, -3).join(" ")).toMatch(/^\w+ mcp add bingo-browser -- npx -y chrome-devtools-mcp@latest$/);
  }
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);

  await dialog.getByRole("button", { name: "Copy Pi command" }).click();
  await expect(dialog.getByRole("status")).toContainText("The command is selected");
  expect(await page.evaluate(() => getSelection()!.toString())).toBe("pi mcp add bingo-browser -- npx -y chrome-devtools-mcp@latest --categoryExperimentalWebmcp --chromeArg=--enable-features=WebMCP");

  const close = dialog.getByRole("button", { name: "Close" });
  await dialog.evaluate((element) => { element.scrollTop = 0; });
  await expect(close).not.toBeInViewport();
  await dialog.hover();
  await page.mouse.wheel(0, 5000);
  await expect(close).toBeInViewport({ ratio: 1 });
  await close.click();
  await expect(dialog).toBeHidden();
});

test("rings stand out on any card color", async ({ page }) => {
  await openBingo(page);
  await fillCard(page, words);
  for (const name of ["Rust", "Mustard", "Night"]) {
    await page.getByRole("button", { name }).click();
    await square(page, 13).focus();
    await page.keyboard.press("ArrowLeft");
    const rings = await square(page, 12).evaluate((element) => [getComputedStyle(element).outlineColor, getComputedStyle(element).boxShadow]);
    expect(rings[0]).toBe("rgb(30, 27, 23)");
    expect(rings[1]).toContain("rgb(244, 239, 229)");
  }
  await play(page);
});
