import { defineConfig } from "@playwright/test";
import config from "../playwright.config";

const attempt = process.env.VISUAL_CONVERGENCE_ATTEMPT;
if (!attempt || !process.env.PLAYWRIGHT_BASE_URL) {
  throw new Error("Visual Convergence needs its capture command and an existing local app");
}

export default defineConfig({
  ...config,
  testDir: "./e2e",
  testMatch: "sidebar.spec.ts",
  outputDir: attempt + "/playwright",
  updateSnapshots: "none",
  snapshotDir: process.env.VISUAL_CONVERGENCE_BASELINE ?? attempt,
  snapshotPathTemplate: "{snapshotDir}/{arg}{ext}",
  retries: 0,
});
