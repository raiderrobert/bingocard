import { readFile } from "node:fs/promises";
import { expect, type BrowserContext, type Page } from "@playwright/test";

export const words = Array.from({ length: 24 }, (_, index) => `Neutral item ${index + 1}`);

/** Opens the maker and returns every request the context makes. */
export async function openBingo(page: Page, path = "/bingo/"): Promise<string[]> {
  const requests = await guard(page.context());
  await page.goto(path);
  await expect(page.locator("#bingo")).toHaveAttribute("data-ready", "");
  await page.evaluate(() => document.fonts.ready);
  return requests;
}

/** Blocks every other site, analytics and newsletter services included, and records what was asked for. */
export async function guard(context: BrowserContext): Promise<string[]> {
  const requests: string[] = [];
  context.on("request", (request) => requests.push(`${request.url()} ${request.headers().referer ?? ""} ${request.postData() ?? ""}`));
  await context.route((url) => /^https?:$/.test(url.protocol) && url.hostname !== "127.0.0.1", (route) => route.abort());
  return requests;
}

export const titleField = (page: Page) => page.getByRole("textbox", { name: "Title" });
export const cardTitle = (page: Page) => page.locator("#bingo-card-title");
export const status = (page: Page) => page.locator("#bingo-status-text");
/** The text a reader sees in each square, in order. */
export const shown = (page: Page) => page.locator(".bingo-text").allTextContents();
export const square = (page: Page, number: number) => page.locator(`[data-square="${number - 1}"]`);
export const squareField = (page: Page) => page.locator(".bingo-text[contenteditable]");
export const ideas = (page: Page) => page.locator(".bingo-idea");
export const savedCard = (page: Page, title: string) => page.locator(".bingo-saved-card").filter({ hasText: title });
export const savedTitles = (page: Page) => page.locator(".bingo-saved-title");
export const play = (page: Page) => page.getByRole("button", { name: "Play", exact: true }).click();
export const edit = (page: Page) => page.getByRole("button", { name: "Edit", exact: true }).click();

/**
 * Moves the pointer off the card. Clicking can scroll the page and leave a square under a still pointer,
 * which then shows its hover color.
 */
export const restPointer = (page: Page) => page.mouse.move(0, 0);

export async function typeIn(page: Page, number: number, text: string): Promise<void> {
  await square(page, number).click();
  await squareField(page).fill(text);
}

/** Pastes through the page's own handler, with the HTML a rich source would add. */
export async function paste(page: Page, selector: string, text: string): Promise<void> {
  await page.locator(selector).evaluate((element, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    data.setData("text/html", `<b style="color:red">${value}</b>`);
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

export async function addList(page: Page, items: string[]): Promise<void> {
  if (items.length > 1) await paste(page, "#bingo-add", items.join("\n"));
  else {
    await page.locator("#bingo-add").fill(items[0]);
    await page.locator("#bingo-add").press("Enter");
  }
}

/** Fills the empty squares in order. */
export async function fillCard(page: Page, items: string[]): Promise<void> {
  await addList(page, items);
  await page.getByRole("button", { name: "Fill empty squares" }).click();
}

/** The link the page copied, read through a stub so no test needs the real clipboard. */
export async function stubClipboard(page: Page, works = true): Promise<() => Promise<string>> {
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

export interface FontStub {
  styles: { url: string; referrer: string | undefined }[];
  files: { url: string; referrer: string | undefined }[];
  failing: "styles" | "files" | null;
  /** While set, font files wait for this before they are answered. */
  held: Promise<void> | null;
}

/** Stands in for Google's font servers. Each family has a Latin file and one for Han characters. Call it after openBingo or guard. */
export async function stubFonts(context: BrowserContext): Promise<FontStub> {
  const stub: FontStub = { styles: [], files: [], failing: null, held: null };
  const file = await readFile(new URL("../src/fonts/newsreader-headline-latin-normal.woff2", import.meta.url));
  await context.route("https://fonts.googleapis.com/**", (route) => {
    const url = new URL(route.request().url());
    stub.styles.push({ url: url.href, referrer: route.request().headers().referer });
    if (stub.failing === "styles") return route.abort();
    const [family, axes] = url.searchParams.get("family")!.split(":");
    const weight = axes.match(/(\d+)$/)![1];
    const face = (name: string, range: string) => `@font-face{font-family:"${family}";font-weight:${weight};font-display:swap;src:url(https://fonts.gstatic.com/s/${encodeURIComponent(family)}/${name}.woff2) format("woff2");unicode-range:${range}}`;
    return route.fulfill({ contentType: "text/css", body: face("latin", "U+0000-00FF") + face("han", "U+4E00-9FFF") });
  });
  await context.route("https://fonts.gstatic.com/**", async (route) => {
    stub.files.push({ url: route.request().url(), referrer: route.request().headers().referer });
    await stub.held;
    if (stub.failing === "files") return route.abort();
    return route.fulfill({ contentType: "font/woff2", headers: { "access-control-allow-origin": "*" }, body: file });
  });
  return stub;
}
