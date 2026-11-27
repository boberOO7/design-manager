# Visual Convergence V1

This adapter implements the shared Visual Convergence workflow at
`~/.codex/workflows/visual-convergence.md` for StudioFlow's Sidebar pilot. Use it
for requested visual acceptance or a redesign that needs rendered evidence.
The capture command reuses the local Playwright configuration and the Sidebar
spec's fixture, sign-in, and route readiness. It needs a running StudioFlow app
pointing at the same disposable local Supabase. Run sequentially with other E2E
and database tasks. The capture lock coordinates this command within one checkout.

    export PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000
    pnpm visual:convergence capture tmp/visual-baseline --implementation current
    pnpm visual:convergence capture tmp/visual-candidate --implementation candidate --baseline tmp/visual-baseline/iteration-0

Use an explicitly accepted capture directory as the pixel baseline. Playwright
uses zero allowed differing pixels at its pixel threshold of zero and leaves
baselines untouched. Use the same browser build, OS, fonts, scale, case matrix,
and fixture data. Compare the cropped sidebar and review the full frame for
context. Mobile states use DOM and interaction assertions plus visual review.
The screenshot CSS hides only the Next.js dev indicator.

## Review and fix

1. Have the design director define the visual criteria when a change needs a
   design contract. Add case-specific assertions in the adapter.
2. Give **visual_reviewer** the run.json and latest evidence paths for the
   affected cases. Review screenshots and existing checks without running the
   browser. Record a verdict per case and evidence iteration.

       {"reviewer":"visual_reviewer","cases":[{"caseId":"calendar-hover-1440x1000-light-en","evidenceIteration":0,"verdict":"pass","summary":"The expanded rail is legible and keeps the header visible."}]}

3. Record the review and check the final status.

       pnpm visual:convergence review tmp/visual-candidate tmp/reviewer-verdict.json
       pnpm visual:convergence status tmp/visual-candidate

4. Fix confirmed defects and capture only affected IDs, with one --only per ID.
   Iteration 0 is the initial capture. Iterations 1 and 2 are the fix rounds.
   Re-review the new evidence. Unchanged cases retain their prior review.

       pnpm visual:convergence capture tmp/visual-candidate --only calendar-hover-1440x1000-light-en

A capture can succeed while the run awaits review. Only status returning zero
means every criterion passed. An interrupted or failed fixture run is not a
pass. If the local lock remains after interruption, check that its recorded
process and its Playwright children have ended before deleting it.

For two implementations, use separate run directories and --implementation
labels with the same semantic route/state/viewport/theme/locale cases. Point
PLAYWRIGHT_BASE_URL at each running local implementation as needed. Use a pixel
baseline only for states that share a visual contract. Omit --baseline for an
assertion-and-review comparison of intentionally different appearances.

    pnpm visual:convergence compare tmp/visual-baseline tmp/visual-candidate

run.ts and capture.ts handle the evidence and verdicts. sidebar.ts contains
StudioFlow's matrix and actions. To extend the pilot, register cases within the
owning Playwright fixture and pass its case list and focused config to the
capture entry point. Autopilot Lite uses this workflow only when visual
acceptance warrants it. Normal Goals and approval rules apply.
