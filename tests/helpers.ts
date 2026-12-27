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
/** The text a reader sees in each square, in order. */
export const shown = (page: Page) => page.locator(".bingo-text").allTextContents();
export const square = (page: Page, number: number) => page.locator(`[data-square="${number - 1}"]`);

export async function pasteList(page: Page, items: string[]): Promise<void> {
  if (!(await page.locator("#bingo-list").evaluate((list: HTMLDetailsElement) => list.open))) await page.getByText("Paste a list").click();
  await page.getByLabel("One square per line").fill(items.join("\n"));
  await page.getByRole("button", { name: "Fill the card" }).click();
}
