import { chromium } from "@playwright/test";
import { resolve } from "node:path";
import { measureFinanceOverview } from "../tests/helpers/finance-overview-timing";

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 3 || args.includes("--help")) {
    console.log("Usage: pnpm exec tsx scripts/measure-finance-overview.ts <app-origin> <first-admin-storage-state> <second-admin-storage-state>");
    process.exitCode = args.includes("--help") ? 0 : 1;
    return;
  }

  const origin = new URL(args[0]);
  const local = origin.hostname === "localhost" || origin.hostname === "127.0.0.1";
  if (origin.username || origin.password || !(origin.protocol === "https:" || (local && origin.protocol === "http:"))) {
    throw new Error("Expected an HTTPS application origin or a local HTTP origin");
  }
  const states = args.slice(1).map(file => resolve(file));
  if (states[0] === states[1]) throw new Error("Supply separate Playwright session files for the two administrators");
  const url = new URL("/finance", origin).href;
  const browser = await chromium.launch();
  try {
    const pages = await Promise.all(states.map(async storageState => {
      const context = await browser.newContext({ storageState, reducedMotion: "reduce" });
      context.setDefaultTimeout(30_000);
      return context.newPage();
    }));
    const sessions = await Promise.all(pages.map(page => measureFinanceOverview(page, url)));
    console.log(JSON.stringify({ event: "finance_overview_concurrent_probe", sessions }, null, 2));
    process.exitCode = sessions.every(session => session.cash.outcome === "ready" && session.economics.outcome === "ready" && !session.clientErrors) ? 0 : 1;
  } finally {
    await browser.close();
  }
}

void main().catch(() => {
  console.error("Finance probe could not start. Check the application origin, Playwright Chromium, and the two authenticated session files.");
  process.exitCode = 1;
});
