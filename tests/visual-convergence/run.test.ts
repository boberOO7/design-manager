import { describe, expect, it } from "vitest";
import { addReview, summarize, type Run } from "./run";

function capturedRun(): Run {
  return {
    version: 1, baseURL: "http://127.0.0.1", implementation: "current", baseline: null, maxFixRounds: 2,
    iteration: 0,
    cases: ["hover", "closed"].map((id) => ({
      id, route: "/calendar", state: id, viewport: { width: 1024, height: 560 },
      theme: "dark", locale: "uk", comparison: "assertions",
      criteria: [
        { id: "capture", kind: "structure", description: "Capture the intended state" },
        { id: "visual", kind: "visual", description: "Review navigation composition" },
      ],
    })),
    attempts: [{ iteration: 0, caseIds: ["hover", "closed"], status: "complete" }],
    evidence: ["hover", "closed"].map((caseId) => ({
      caseId, iteration: 0, signature: caseId, browser: "chromium", screenshot: caseId + ".png",
      checks: [{ criterion: "capture", status: "pass" }],
    })),
    reviews: [],
  };
}

function pass(run: Run, caseId: string, evidenceIteration: number) {
  addReview(run, { reviewer: "visual_reviewer", cases: [{ caseId, evidenceIteration, verdict: "pass", summary: "Verified" }] });
}

describe("Visual Convergence verdict", () => {
  it("requires a visual verdict for every capture and invalidates only recaptured approvals", () => {
    const run = capturedRun();
    pass(run, "hover", 0);
    pass(run, "closed", 0);
    expect(summarize(run).verdict).toBe("passed");

    run.iteration = 1;
    run.attempts.push({ iteration: 1, status: "complete", caseIds: ["hover"] });
    run.evidence.push({ ...run.evidence[0], iteration: 1 });
    expect(() => pass(run, "hover", 0)).toThrow("latest screenshot");
    expect(summarize(run).defects.map((entry) => entry.caseId)).toEqual(["hover"]);
    expect(summarize(run).verdict).toBe("unverified");
    pass(run, "hover", 1);
    expect(summarize(run).verdict).toBe("passed");
  });

  it("keeps a failed fixture attempt blocking until its own state is recaptured", () => {
    const run = capturedRun();
    run.attempts[0].status = "error";
    pass(run, "hover", 0);
    pass(run, "closed", 0);
    run.iteration = 1;
    run.attempts.push({ iteration: 1, status: "complete", caseIds: ["hover"] });
    run.evidence.push({ ...run.evidence[0], iteration: 1 });
    pass(run, "hover", 1);
    expect(summarize(run).verdict).toBe("blocked");
  });

  it("reports remaining failed criteria as blocked at the fix-round limit", () => {
    const run = capturedRun();
    run.evidence[0].checks[0].status = "fail";
    expect(summarize(run).verdict).toBe("needs-fixes");
    run.iteration = 2;
    expect(summarize(run).verdict).toBe("blocked");
  });
});
