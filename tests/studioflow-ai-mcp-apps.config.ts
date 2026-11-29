import { playwrightOutputDir } from "./helpers/local-artifacts.cjs";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "studioflow-ai-mcp-apps.spec.ts",
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    browserName: "chromium",
    headless: true,
    viewport: { width: 1180, height: 850 },
    screenshot: "only-on-failure",
  },
  outputDir: playwrightOutputDir("studioflow-ai-mcp-apps"),
});
