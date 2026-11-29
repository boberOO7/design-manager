import { playwrightOutputDir, studioFlowRoot } from "./helpers/local-artifacts.cjs";
import { execFileSync } from "node:child_process";
import { defineConfig } from "@playwright/test";
import { z } from "zod";

const targetOrigin = z.url().parse(process.env.STUDIOFLOW_AI_TEST_ORIGIN ?? "http://127.0.0.1:3837");
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(targetOrigin).hostname)) {
  throw new Error("AI integration browser tests require a loopback application origin");
}
// Read only the local CLI status and refuse to derive credentials from dotenv.
const local = z.object({ API_URL: z.url(), PUBLISHABLE_KEY: z.string().min(1), SERVICE_ROLE_KEY: z.string().min(1) })
  .parse(JSON.parse(execFileSync("pnpm", ["exec", "supabase", "status", "-o", "json"], {
  cwd: studioFlowRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  })));
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(local.API_URL).hostname)) {
  throw new Error("AI integration fixtures require local Supabase");
}

process.env.EQUIPMENT_TEST_SUPABASE_URL = local.API_URL;
process.env.EQUIPMENT_TEST_SERVICE_KEY = local.SERVICE_ROLE_KEY;
process.env.EQUIPMENT_TEST_PUBLISHABLE_KEY = local.PUBLISHABLE_KEY;
process.env.STUDIOFLOW_AI_TEST_ORIGIN = targetOrigin;

export default defineConfig({
  outputDir: playwrightOutputDir("ai-integration"),
  testDir: "./e2e",
  testMatch: "ai-integration.spec.ts",
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: targetOrigin,
    viewport: { width: 1280, height: 900 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
