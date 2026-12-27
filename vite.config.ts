import { defineConfig } from "vitest/config";

/** The path the app is hosted under. Files are written under the same path, so dist/ can be a site root. Override it with BINGO_BASE, for example BINGO_BASE=/ */
const base = process.env.BINGO_BASE ?? "/bingo/";
if (!/^\/([\w-]+\/)*$/.test(base)) throw new Error("BINGO_BASE must start and end with a slash, like /bingo/");

export default defineConfig({
  base,
  build: { outDir: `dist${base}`, emptyOutDir: true },
  test: { include: ["src/**/*.test.ts"] },
});
