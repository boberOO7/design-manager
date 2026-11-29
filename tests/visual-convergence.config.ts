import { join } from "node:path";
import { defineConfig } from "@playwright/test";
import config from "../playwright.config";
import { resolveArtifactDirectory } from "./helpers/local-artifacts.cjs";

const configuredAttempt = process.env.VISUAL_CONVERGENCE_ATTEMPT;
if (!configuredAttempt || !process.env.PLAYWRIGHT_BASE_URL) {
  throw new Error("Visual Convergence needs its capture command and an existing local app");
}
const attempt = resolveArtifactDirectory(configuredAttempt);
process.env.VISUAL_CONVERGENCE_ATTEMPT = attempt;

export default defineConfig({
  ...config,
  testDir: "./e2e",
  testMatch: "sidebar.spec.ts",
  outputDir: join(attempt, "playwright"),
  updateSnapshots: "none",
  snapshotDir: process.env.VISUAL_CONVERGENCE_BASELINE || attempt,
  snapshotPathTemplate: "{snapshotDir}/{arg}{ext}",
  retries: 0,
});
