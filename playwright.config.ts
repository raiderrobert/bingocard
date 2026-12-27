import { defineConfig } from "@playwright/test";

const port = 4323;

/** Runs against the production build, under the path it is hosted at. */
export default defineConfig({
  testDir: "./tests",
  timeout: 15_000,
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 1000 } } },
    { name: "tablet", use: { viewport: { width: 768, height: 1024 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: "narrow", use: { viewport: { width: 320, height: 720 }, hasTouch: true } },
  ],
  webServer: {
    command: `pnpm build && pnpm preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}/bingo/`,
  },
});
