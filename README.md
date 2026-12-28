# bingocard

Make a 5×5 bingo card in the browser, share it with a link, play it and save it as an image. There is no account, server, database or analytics.

- Type straight on the card. Drag squares to swap them, by mouse, pen or touch (press briefly first).
- Keep spare ideas in a tray under the card. Add one at a time or paste a list, then drag them on or fill the empty squares.
- Everything dragging does also works from the keyboard: Space picks up, the arrow keys move, Space drops and Escape cancels. The Move square button does the same with clicks.
- Undo takes back the last change, from its message or with Ctrl+Z (Cmd+Z on a Mac).
- Pick a color set or any three colors, any Google font, a BINGO header, and a free center with your own wording.
- A share link holds the whole card, so it opens on any device. The person who opens it can mark it, or make a copy, without changing yours or losing their own cards.
- Download a PNG as a square, an Instagram post, a story or a US Letter page.
- An AI agent in the browser can fill in a card for you ([below](#fill-in-a-card-with-an-ai-agent)).

## Run it

You need Node 22.12 or newer and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm dev                 # http://localhost:5173/bingo/
pnpm test                # unit tests
pnpm build               # type check, then write dist/bingo/
pnpm preview             # serve the build
pnpm fonts               # refresh the list of Google fonts
```

The browser tests build the app and run against that build:

```sh
pnpm exec playwright install chromium
pnpm test:browser --workers=2
```

They block every other site, and stand in for Google's font servers, so they run offline.

## Host it

The build is static files. It expects to live at `/bingo/`, and writes to `dist/bingo/` so that `dist/` can be served as a site root. Set `BINGO_BASE` when building to use another path, for example `BINGO_BASE=/ pnpm build`.

`wrangler.json` serves the build at robertroskam.com/bingo/ as a Cloudflare Worker with only static assets. Its `base_path` puts the contents of `dist/bingo/` at `/bingo/`, so build with the default path. It needs Wrangler 4.148 or later, which isn't a dependency here:

```sh
pnpm build
pnpm dlx wrangler deploy
```

Share links look like `https://example.com/bingo/#card=1.…`. The host only needs to serve `index.html` at `/bingo/`, and redirect `/bingo` there. Browsers keep the part after `#` through a redirect and never send it to the server.

Don't add analytics, session replay or a tag manager to this page. The address holds the card. The page's Content Security Policy blocks scripts and requests to other sites, apart from Google's font servers, so a script added by a host won't run.

## Privacy and untrusted links

- Cards are kept in local storage, one key per card (`bingo-card:<id>`), with their look and ideas. Cards saved by older versions have fewer fields and open with the original look. Marks on shared cards are kept separately, for the 30 most recent links.
- Anyone with a share link can read the card. Marks are only included when you ask, and text you can't see, such as your ideas or the square hidden behind a free center, is never included.
- The default card asks no other site for anything. Choosing a Google font, or opening a card that uses one, loads it from `fonts.googleapis.com` and `fonts.gstatic.com`. Those requests name the font, never the card's text, and send no referrer from this page. Google sees the visitor's IP address, the site's origin on font files, and which parts of a font are needed (for example, its Japanese characters).
- Colors from links and storage must be six-digit hex, and fonts must be on the bundled list.
- A link is checked before use: size, encoding, shape, and the length of every field. Control characters and text-direction overrides are removed. Card text only reaches the page as text, never as HTML.

The link format is `#card=`, a version, a dot, and base64url JSON:

- `1.` is a card with the original look: `[title, free center (0 or 1), 25 squares, marks (optional)]`.
- `2.` adds the look: `[title, free center, 25 squares, header (0 or 1), [background, text, marked], font, marks (optional)]`. Colors are six hex digits, and an empty font is the site's own.

Marks are a bitmask. Cards with the original look still get version 1 links.

## Fill in a card with an AI agent

In browsers with [WebMCP](https://developer.chrome.com/docs/ai/webmcp), the page offers one tool, `prefill_bingo_card`. It runs in the page, puts a new card in the editor, and keeps the cards you already have. It doesn't share or send anything. Other browsers skip it.

To use it from Claude Code, Codex or Pi, pick the command for your assistant and run it once in a terminal. It adds Google's Chrome DevTools MCP server and needs Google Chrome and Node.js:

```sh
claude mcp add bingo-browser -- npx -y chrome-devtools-mcp@latest --categoryExperimentalWebmcp --chromeArg=--enable-features=WebMCP
codex mcp add bingo-browser -- npx -y chrome-devtools-mcp@latest --categoryExperimentalWebmcp --chromeArg=--enable-features=WebMCP
pi mcp add bingo-browser -- npx -y chrome-devtools-mcp@latest --categoryExperimentalWebmcp --chromeArg=--enable-features=WebMCP
```

The Claude Code command has been tried against the live page. The Codex and Pi ones have not.

Then start a new session and ask: "Open https://robertroskam.com/bingo/ and use the page's tool to make a bingo card about office life." Your assistant opens a separate Chrome window and can see anything in it. The card is saved only in that window, so share or download it from there. The MCP button on the page shows the same steps.

WebMCP is a Chrome origin trial. Without a trial token for the site, turn on `chrome://flags/#enable-webmcp-testing` or start Chrome with `--enable-features=WebMCP`.

| Input | Type | Meaning |
| --- | --- | --- |
| `title` | string, required | Up to 80 characters |
| `squares` | array of strings, required | 24 or 25 items in row-major order, each up to 120 characters. An empty string leaves a square blank |
| `free_center` | boolean | Defaults to true with 24 squares and false with 25 |
| `free_center_text` | string | Text for the free center, only with 24 squares. Defaults to "Free space" |

With 24 squares, the center is left out and becomes the free square. With 25, the 13th item is the center; add `free_center: true` to make it a free square with that text.

To try it from the browser console:

```js
const tools = await document.modelContext.getTools();
const tool = tools.find(({ name }) => name === "prefill_bingo_card");
await document.modelContext.executeTool(tool, {
  title: "Rainy day bingo",
  squares: Array.from({ length: 24 }, (_, i) => `Item ${i + 1}`),
  free_center_text: "Tea break",
});
```

It answers with JSON text: `{ ok: true, saved, free_center, message }`, or `{ ok: false, error }` with everything that needs fixing. After an error, nothing on the page has changed.

## Where things are

| File | What it does |
| --- | --- |
| `src/card.ts` | The card, text cleaning, share links, pasted lists and text fitting. No DOM |
| `src/storage.ts` | Cards and marks saved in this browser |
| `src/board.ts` | Moving text between squares and ideas, filling and shuffling. No DOM |
| `src/colors.ts` | Color sets, contrast and the colors a card is drawn with. No DOM |
| `src/maker.ts` | The page's behavior |
| `src/editable.ts` | Typing plain text on the card |
| `src/drag.ts` | Dragging by mouse, pen and touch |
| `src/fonts.ts`, `src/font-picker.ts` | Searching, choosing and loading Google fonts |
| `src/google-fonts.json` | Font names and weights, written by `scripts/update-fonts.mjs` |
| `src/saved-cards.ts` | The list of saved cards |
| `src/image.ts`, `src/image-layout.ts` | The PNG |
| `src/prefill.ts` | The `prefill_bingo_card` schema, checks and replies |
| `src/webmcp.ts` | Registers any tool with the browser. Copied from client-side-mcp; see `src/webmcp.SOURCE.md` |

`src/webmcp.ts` is an exact copy from [client-side-mcp](https://github.com/raiderrobert/client-side-mcp), and the only file that touches the browser's WebMCP API. The bingo schema, checks and behavior belong to this app.

## Fonts

Newsreader and Source Serif 4 are used under the SIL Open Font License. The licenses are in `src/fonts/`.

## License

[MIT](LICENSE). The fonts keep their own license.
