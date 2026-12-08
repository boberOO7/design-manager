import "server-only";

import { randomUUID } from "node:crypto";

type Section = "shell" | "cash" | "economics";
type Outcome = "started" | "ready" | "partial" | "error" | "setup" | "denied";

export function startFinanceOverviewTiming() {
  const renderId = randomUUID();
  const started = performance.now();
  const record = (section: Section, outcome: Outcome) => {
    console.info(JSON.stringify({ event: "finance_overview_timing", renderId, section, outcome,
      durationMs: Math.round(performance.now() - started) }));
  };
  record("shell", "started");
  return { renderId, record };
}
