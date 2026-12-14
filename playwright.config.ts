import { playwrightOutputDir, studioFlowRoot } from "./tests/helpers/local-artifacts.cjs";
import { execFileSync } from "node:child_process";
import { defineConfig } from "@playwright/test";
import { z } from "zod";

const performanceRun = process.env.STUDIOFLOW_PERF === "1";
if (performanceRun) {
  // A loopback server can still be a proxy or a build configured for production.
  for (const key of ["PLAYWRIGHT_BASE_URL", "PLAYWRIGHT_WEB_SERVER_COMMAND",
    "STUDIOFLOW_AI_TEST_DB_CONTAINER", "SUPABASE_WORKDIR", "DOCKER_CONTEXT"]) {
    if (process.env[key] !== undefined) throw new Error(`perf:check refuses ${key}`);
  }
  const socket = "unix:///var/run/docker.sock";
  if (process.env.DOCKER_HOST && process.env.DOCKER_HOST !== socket) throw new Error("perf:check requires local Docker");
  process.env.DOCKER_HOST = socket;
  process.env.DO_NOT_TRACK = "1";
  process.env.NEXT_TELEMETRY_DISABLED = "1";
  for (const [service, port, published] of [["db", 5432, 54322], ["kong", 8000, 54321]] as const) {
    const metadata = execFileSync("docker", ["inspect", "--format",
      '{{index .Config.Labels "com.supabase.cli.project"}} {{index .Config.Labels "com.supabase.cli.workdir"}} ' +
      `{{(index (index .NetworkSettings.Ports "${port}/tcp") 0).HostPort}}`, `supabase_${service}_design-manager`],
    { encoding: "utf8" }).trim();
    if (metadata !== `design-manager ${studioFlowRoot} ${published}`) {
      throw new Error(`perf:check requires the local ${service} container for this checkout`);
    }
  }
}

// Browser tests use only the running local Supabase stack, never .env.local's target.
const local = z.object({ API_URL: z.url(), PUBLISHABLE_KEY: z.string(), SERVICE_ROLE_KEY: z.string() }).parse(JSON.parse(execFileSync("pnpm", ["exec", "supabase", "status", "-o", "json"], { cwd: studioFlowRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })));
if (!["localhost", "127.0.0.1"].includes(new URL(local.API_URL).hostname)) throw new Error("Equipment UI tests require local Supabase");
if (performanceRun && local.API_URL !== "http://127.0.0.1:54321") throw new Error("Unexpected perf:check API target");
process.env.EQUIPMENT_TEST_SUPABASE_URL = local.API_URL;
process.env.EQUIPMENT_TEST_SERVICE_KEY = local.SERVICE_ROLE_KEY;
process.env.EQUIPMENT_TEST_PUBLISHABLE_KEY = local.PUBLISHABLE_KEY;

// Focused checks can reuse an already-running local app without starting/building
// another server. Its Supabase target must match the running local fixture stack.
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3100";
if (!["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname)) throw new Error("Browser tests require a local application");

export default defineConfig({
  outputDir: playwrightOutputDir("e2e"),
  testDir: "./tests/e2e",
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  use: { actionTimeout: 10_000, baseURL, viewport: { width: 1440, height: 1000 }, screenshot: "only-on-failure", trace: "retain-on-failure" },
  webServer: process.env.PLAYWRIGHT_BASE_URL ? undefined : {
    cwd: studioFlowRoot,
    command: process.env.PLAYWRIGHT_WEB_SERVER_COMMAND ?? "pnpm build && pnpm start --hostname 127.0.0.1 --port 3100",
    url: "http://127.0.0.1:3100/login",
    reuseExistingServer: false,
    timeout: 180_000,
    env: { NEXT_PUBLIC_SUPABASE_URL: local.API_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: local.PUBLISHABLE_KEY, SUPABASE_SECRET_KEY: local.SERVICE_ROLE_KEY },
  },
});
