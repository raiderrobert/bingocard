import { defineConfig } from "vitest/config";

/** The path the app is hosted under. Override it with BINGO_BASE, for example BINGO_BASE=/ */
const base = process.env.BINGO_BASE ?? "/bingo/";
if (!/^\/([\w-]+\/)*$/.test(base)) throw new Error("BINGO_BASE must start and end with a slash, like /bingo/");

export default defineConfig({
  base,
  // The files sit under the same path as their URLs, so dist/ can be served as a site root.
  build: { outDir: `dist${base}`, emptyOutDir: true },
  test: { include: ["src/**/*.test.ts"] },
});
