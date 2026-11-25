import { z } from "zod";

export const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const criterion = z.object({ id, description: z.string().min(1), kind: z.enum(["structure", "function", "pixel", "visual"]) });
const visualCase = z.object({
  id,
  route: z.string().startsWith("/"),
  state: id,
  viewport: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }),
  theme: z.enum(["light", "dark"]),
  locale: z.string().min(1),
  comparison: z.enum(["pixel", "assertions"]),
  criteria: z.array(criterion),
});
const check = z.object({ criterion: id, status: z.enum(["pass", "fail", "unverified"]), detail: z.string().optional() });
export const evidenceSchema = z.object({
  caseId: id,
  iteration: z.number().int().nonnegative(),
  browser: z.string(),
  signature: z.string(),
  screenshot: z.string().optional(),
  contextScreenshot: z.string().optional(),
  baseline: z.string().optional(),
  diff: z.string().optional(),
  checks: z.array(check),
});

export const reviewSchema = z.object({
  reviewer: z.literal("visual_reviewer"),
  cases: z.array(z.object({
    caseId: id,
    evidenceIteration: z.number().int().nonnegative(),
    verdict: z.enum(["pass", "fail", "unverified"]),
    summary: z.string().min(1),
  })).min(1),
});

export const runSchema = z.object({
  version: z.literal(1),
  implementation: id,
  baseURL: z.string().url(),
  baseline: z.string().nullable(),
  maxFixRounds: z.literal(2),
  iteration: z.number().int().min(0).max(2),
  cases: z.array(visualCase),
  attempts: z.array(z.object({
    iteration: z.number().int().nonnegative(),
    caseIds: z.array(id),
    status: z.enum(["running", "complete", "error"]),
  })),
  evidence: z.array(evidenceSchema),
  reviews: z.array(reviewSchema.shape.cases.element),
});

export type VisualCase = z.infer<typeof visualCase>;
export type Evidence = z.infer<typeof evidenceSchema>;
export type Run = z.infer<typeof runSchema>;
export type Review = z.infer<typeof reviewSchema>;

export function latestEvidence(run: Run, caseId: string) {
  const attempt = run.attempts.findLast((entry) => entry.caseIds.includes(caseId));
  return run.evidence.find((entry) => entry.caseId === caseId && entry.iteration === attempt?.iteration);
}

export function summarize(run: Run) {
  const defects: { caseId: string; criterion: string; status: "fail" | "unverified"; detail?: string }[] = [];
  const cases = run.cases.map((visualCase) => {
    const evidence = latestEvidence(run, visualCase.id);
    const review = run.reviews.findLast((entry) =>
      entry.caseId === visualCase.id && entry.evidenceIteration === evidence?.iteration);
    const criteria = visualCase.criteria.map((criterion) => {
      const result = criterion.kind === "visual"
        ? { status: review?.verdict, detail: review?.summary }
        : evidence?.checks.find((entry) => entry.criterion === criterion.id);
      const status = result?.status ?? "unverified";
      if (status !== "pass") defects.push({ caseId: visualCase.id, criterion: criterion.id, status, detail: result?.detail });
      return { criterion: criterion.id, status };
    });
    return { caseId: visualCase.id, evidenceIteration: evidence?.iteration, criteria };
  });
  const latest = run.attempts.at(-1);
  const verdict = !latest || latest.status === "running" ? "pending-capture"
    : run.cases.some(({ id }) => run.attempts.findLast((attempt) => attempt.caseIds.includes(id))?.status === "error") ? "blocked"
    : defects.length === 0 ? "passed"
    : defects.some((entry) => entry.status === "fail") ? (run.iteration === run.maxFixRounds ? "blocked" : "needs-fixes")
    : "unverified";
  return { verdict, defects, caseVerdicts: cases };
}

export function addReview(run: Run, review: Review) {
  const seen = new Set<string>();
  for (const entry of review.cases) {
    const evidence = latestEvidence(run, entry.caseId);
    if (!evidence?.screenshot || evidence.iteration !== entry.evidenceIteration || seen.has(entry.caseId)) {
      throw new Error('Review requires one verdict per case on its latest screenshot evidence: ' + entry.caseId);
    }
    if (run.reviews.some((prior) => prior.caseId === entry.caseId && prior.evidenceIteration === entry.evidenceIteration)) {
      throw new Error('Review already recorded for this evidence: ' + entry.caseId);
    }
    seen.add(entry.caseId);
  }
  run.reviews.push(...review.cases);
}
