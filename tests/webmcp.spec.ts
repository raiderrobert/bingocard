import { expect, test, type Page } from "@playwright/test";
import { openBingo, shown, square, titleField, words } from "./helpers";

// Turns on Chromium's own WebMCP where the installed build has it.
test.use({ launchOptions: { args: ["--enable-features=WebMCP"] } });

type Tool = { name: string; description: string; inputSchema: unknown; execute: (input: unknown, options: object) => unknown };
type Context = { getTools(): Promise<Tool[]>; executeTool(tool: Tool, input: unknown): Promise<unknown> };

/** A stand-in for browsers without WebMCP: it holds what the page registers and nothing more. */
async function stubModelContext(page: Page, refuse = false): Promise<void> {
  await page.addInitScript((refused) => {
    const tools: Tool[] = [];
    const context = {
      registerTool: async (tool: Tool, { signal }: { signal: AbortSignal }) => {
        if (refused) throw new DOMException("Duplicate tool name", "InvalidStateError");
        tools.push(tool);
        signal.addEventListener("abort", () => tools.splice(tools.indexOf(tool), 1));
      },
      getTools: async () => tools,
      executeTool: async (tool: Tool, input: unknown) => tool.execute(input, { signal: new AbortController().signal }),
    };
    Object.defineProperty(document, "modelContext", { value: context, configurable: true });
  }, refuse);
}

/** Finds the tool the way an agent does, then calls it. */
async function prefill(page: Page, input: unknown): Promise<{ result?: Record<string, unknown>; error?: string }> {
  return page.evaluate(async (value) => {
    const context = (document as unknown as { modelContext: Context }).modelContext;
    const tool = (await context.getTools()).find((candidate) => candidate.name === "prefill_bingo_card");
    if (!tool) return { error: "not registered" };
    try {
      // Chromium may encode the tool's string reply once more on the way out.
      let output = await context.executeTool(tool, value);
      while (typeof output === "string") output = JSON.parse(output);
      return { result: output };
    } catch (error) {
      return { error: String((error as Error).message ?? error) };
    }
  }, input) as Promise<{ result?: Record<string, unknown>; error?: string }>;
}

const input = { title: "Agent made this", squares: words, free_center_text: "Snack time" };
const expected = [...words.slice(0, 12), "Snack time", ...words.slice(12)];

test("an agent fills a new card, keeping earlier work", async ({ page, browser }) => {
  await stubModelContext(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => void Object.assign(window, { copied: text }) } });
  });
  const logs: string[] = [];
  page.on("console", (message) => logs.push(message.text()));
  const requests = await openBingo(page);
  await titleField(page).fill("Made by hand");
  const before = requests.length;

  expect(await prefill(page, input)).toMatchObject({ result: { ok: true, saved: true, free_center: true } });
  await expect(page.locator("#bingo-card-title")).toHaveText("Agent made this");
  await expect(titleField(page)).toHaveValue("Agent made this");
  await expect(page.locator("#bingo-square-input")).toHaveValue("Neutral item 1");
  expect(await shown(page)).toEqual(expected);
  expect(requests.length).toBe(before);
  expect(new URL(page.url()).hash).toBe("");
  expect(await page.evaluate(() => "copied" in window)).toBe(false);
  expect(logs.join("\n")).not.toMatch(/Agent made this|Neutral item/);

  // The filled card behaves like any other: edit it, share it, open it elsewhere.
  await page.locator("#bingo-square-input").fill("Edited by hand");
  await page.getByRole("button", { name: "Copy share link" }).click();
  await expect(page.locator("#bingo-status-text")).toHaveText("Link copied.");
  const url = await page.evaluate(() => (window as unknown as { copied: string }).copied);
  const clean = await browser.newContext();
  const other = await clean.newPage();
  await openBingo(other, url);
  expect(await shown(other)).toEqual(["Edited by hand", ...expected.slice(1)]);
  await clean.close();

  await page.getByRole("combobox", { name: "Your cards" }).selectOption({ label: "Made by hand" });
  await expect(page.locator("#bingo-card-title")).toHaveText("Made by hand");
});

test("Chromium's own WebMCP lists and runs the tool", async ({ page }) => {
  await openBingo(page);
  test.skip(!(await page.evaluate(() => "modelContext" in document)), "This Chromium has no WebMCP");
  expect(await prefill(page, { ...input, squares: words.slice(1) })).toEqual({ result: { ok: false, error: expect.stringContaining("squares has 23 items") } });
  const twentyFive = [...words, "Neutral item 25"];
  expect(await prefill(page, { title: "Native", squares: twentyFive, free_center: true })).toMatchObject({ result: { ok: true, free_center: true } });
  expect(await shown(page)).toEqual(twentyFive);
  await expect(square(page, 13)).toHaveAttribute("data-marked", "");
});

test("bad input changes nothing and says what to fix", async ({ page }) => {
  await stubModelContext(page);
  await openBingo(page);
  await titleField(page).fill("Untouched");
  const storage = () => page.evaluate(() => JSON.stringify({ ...localStorage }));
  const before = await storage();
  for (const [bad, message] of [
    ["text", "Send an object"],
    [{ ...input, squares: words.slice(1) }, "squares has 23 items"],
    [{ ...input, squares: [...words.slice(1), "x".repeat(121)] }, "squares[23] is 121 characters"],
    [{ ...input, title: 5 }, "title must be a string"],
    [{ ...input, share: true }, '"share" isn\'t an option'],
  ] as const) {
    expect((await prefill(page, bad)).result).toEqual({ ok: false, error: expect.stringContaining(message) });
  }
  await expect(page.locator("#bingo-card-title")).toHaveText("Untouched");
  expect(await storage()).toBe(before);
});

test("filling from a shared link leaves that card one step back", async ({ page }) => {
  await stubModelContext(page);
  const payload = Buffer.from(JSON.stringify(["Shared card", 0, [...words, "Last"]])).toString("base64url");
  await openBingo(page, `/bingo/#card=1.${payload}`);
  expect(await prefill(page, input)).toMatchObject({ result: { ok: true } });
  await expect(page.locator("#bingo-editor")).toBeVisible();
  await page.goBack();
  await expect(page.locator("#bingo-card-title")).toHaveText("Shared card");
});

test("a tool call won't replace work the browser can't save", async ({ page }) => {
  await stubModelContext(page);
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  });
  await openBingo(page);
  await titleField(page).fill("Only copy");
  expect((await prefill(page, input)).result).toEqual({ ok: false, error: expect.stringContaining("Nothing was changed.") });
  await expect(page.locator("#bingo-card-title")).toHaveText("Only copy");
});

for (const [name, setUp] of [
  ["without WebMCP", (page: Page) => page.addInitScript(() => {
    Object.defineProperty(document, "modelContext", { value: undefined });
  })],
  ["when the browser refuses the tool", (page: Page) => stubModelContext(page, true)],
] as const) {
  test(`editing works ${name}`, async ({ page }) => {
    await setUp(page);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openBingo(page);
    await titleField(page).fill("By hand");
    await expect(page.locator("#bingo-card-title")).toHaveText("By hand");
    expect(errors).toEqual([]);
  });
}

test("the tool goes when the page does, but stays for the back button", async ({ page }) => {
  await stubModelContext(page);
  await openBingo(page);
  const count = (persisted: boolean) => page.evaluate(async (kept) => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: kept }));
    return (await (document as unknown as { modelContext: Context }).modelContext.getTools()).length;
  }, persisted);
  expect(await count(true)).toBe(1);
  expect(await count(false)).toBe(0);
});
