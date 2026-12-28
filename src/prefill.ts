import {
  BingoError, blankCard, CENTER, cleanText, DEFAULT_FREE_TEXT, isTooLong, SQUARE_LIMIT, SQUARES, TITLE_LIMIT, type BingoCard,
} from "./card";
import type { Tool } from "./webmcp";

/**
 * The page's WebMCP tool: an AI agent in the visitor's browser can fill in a card.
 * It runs entirely in the page. See the README for how to call it.
 */
export const PREFILL_TOOL = "prefill_bingo_card";

export const PREFILL_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "squares"],
  properties: {
    title: {
      type: "string",
      maxLength: TITLE_LIMIT,
      description: `The card's title, up to ${TITLE_LIMIT} characters.`,
    },
    squares: {
      type: "array",
      minItems: SQUARES - 1,
      maxItems: SQUARES,
      items: { type: "string", maxLength: SQUARE_LIMIT },
      description:
        "Plain text for each square in row-major order: left to right, then top to bottom. " +
        "Send 24 to leave out the center, which becomes a free square. " +
        "Send 25 to include the center as the 13th item. An empty string leaves a square blank.",
    },
    free_center: {
      type: "boolean",
      description:
        "Whether the center is a free square that starts marked. Defaults to true with 24 squares and false with 25. " +
        "With 25 squares and true, the 13th item is the free square's text.",
    },
    free_center_text: {
      type: "string",
      maxLength: SQUARE_LIMIT,
      description: `Text for the free center when sending 24 squares. Defaults to "${DEFAULT_FREE_TEXT}". Don't send it with 25.`,
    },
  },
} as const;

const PREFILL_DESCRIPTION =
  "Fill in a new 5x5 bingo card in the editor on this page, where the person can see and change it. " +
  "Cards they already made are kept. Nothing is shared, published or sent anywhere.";

/** The browser doesn't check input against the schema, so every rule is checked here, before anything changes. */
export function cardFromTool(input: unknown): BingoCard {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new BingoError("Nothing was changed. Send an object with title and squares.");
  }
  const { title, squares, free_center: free, free_center_text: freeText, ...unknown } = input as Record<string, unknown>;
  const problems: string[] = [];
  const checkText = (name: string, value: unknown, limit: number) => {
    if (typeof value !== "string") problems.push(`${name} must be a string.`);
    else if (isTooLong(value, limit)) problems.push(`${name} is ${Array.from(cleanText(value)).length} characters; the limit is ${limit}.`);
  };

  for (const name of Object.keys(unknown).slice(0, 5)) {
    problems.push(`${JSON.stringify(name.slice(0, 40))} isn't an option; use ${Object.keys(PREFILL_SCHEMA.properties).join(", ")}.`);
  }
  checkText("title", title, TITLE_LIMIT);
  if (free !== undefined && typeof free !== "boolean") problems.push("free_center must be true or false.");
  if (freeText !== undefined) checkText("free_center_text", freeText, SQUARE_LIMIT);

  if (!Array.isArray(squares)) problems.push("squares must be an array of 24 or 25 strings.");
  else if (squares.length !== SQUARES && squares.length !== SQUARES - 1) {
    problems.push(`squares has ${squares.length} items; send 24 with a free center, or 25.`);
  } else {
    Array.from(squares).forEach((text, index) => checkText(`squares[${index}]`, text, SQUARE_LIMIT));
    if (squares.length === SQUARES - 1 && free === false) {
      problems.push("24 squares need a free center; send 25 squares or leave out free_center.");
    }
    if (squares.length === SQUARES && freeText !== undefined) {
      problems.push("free_center_text only goes with 24 squares; put the center's text in squares[12] instead.");
    }
  }
  if (problems.length > 0) throw new BingoError(`Nothing was changed. ${problems.join(" ")}`);

  const items = (squares as string[]).map(cleanText);
  const isFree = items.length === SQUARES - 1 || free === true;
  const center = items.length === SQUARES ? items[CENTER] : freeText === undefined ? DEFAULT_FREE_TEXT : cleanText(freeText as string);
  const around = items.length === SQUARES ? items.filter((_, index) => index !== CENTER) : items;
  return {
    ...blankCard(),
    title: cleanText(title as string),
    free: isFree,
    freeText: isFree ? center : DEFAULT_FREE_TEXT,
    squares: [...around.slice(0, CENTER), isFree ? "" : center, ...around.slice(CENTER)],
  };
}

/**
 * `fill` shows the card and says whether it was saved. It may throw to refuse, and then nothing has changed.
 * Chromium hides a thrown message from the agent ("Tool execution failed."), so problems go in the reply.
 * The reply never repeats the card's text.
 */
export function prefillTool(fill: (card: BingoCard) => boolean): Tool {
  return {
    name: PREFILL_TOOL,
    description: PREFILL_DESCRIPTION,
    inputSchema: PREFILL_SCHEMA,
    execute: (input) => {
      let card: BingoCard;
      let saved: boolean;
      try {
        card = cardFromTool(input);
        saved = fill(card);
      } catch (error) {
        if (error instanceof BingoError) return JSON.stringify({ ok: false, error: error.message });
        throw error;
      }
      return JSON.stringify({
        ok: true,
        saved,
        free_center: card.free,
        message: saved
          ? "The card is in the editor and saved in this browser. It has not been shared."
          : "The card is in the editor, but this browser can't save it. It has not been shared.",
      });
    },
  };
}
