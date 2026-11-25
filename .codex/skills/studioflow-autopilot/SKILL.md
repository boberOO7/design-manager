---
name: studioflow-autopilot
description: Carry an explicitly invoked StudioFlow task through implementation and checks, with independent review for material risk.
---

# StudioFlow Autopilot Lite

Use only when invoked as `$studioflow-autopilot`. Follow [AGENTS.md](../../../AGENTS.md) for invariants, permissions, and validation.

- **Simple, low-risk tasks.** Implement directly and run the relevant checks. Proceed without a formal spec, plan, Goal, or subagent by default.
- **Complex or risky changes.** Record concise acceptance criteria, scope and exclusions, and relevant edge cases. Map each requirement to its intended change and focused check. Keep this in the thread. Save or update one task-scoped `spec.md` only when decisions need to carry across sessions or implementers.
- **Risky changes.** Before implementation, use the plan mode of [StudioFlow Review](../studioflow-review/SKILL.md) for risky architecture changes, financial logic, migrations, and authorization. After implementation, use diff mode for these and other material risks, including historical data integrity and cross-domain behavior, or when independent review is requested.

The main agent owns implementation and validation. Give `code_mapper` a distinct unanswered tracing question only when needed. Reuse its map and existing validation evidence in reviews. For intentional redesigns or new visual surfaces, use `design_director` for the design contract before implementation and `visual_reviewer` for rendered review afterward, with the relevant [Impeccable playbook](../../../.agents/skills/impeccable/SKILL.md) when useful.

For complex or risky changes, update the requirement mapping with actual changes and check evidence. Finish when acceptance criteria, required checks, and applicable review pass. Fix confirmed findings and rerun affected checks. Assess residual data and test contamination before classifying teardown failures. Report confirmed pre-existing failures and check limitations. Keep unresolved required checks and data-safety issues open.

For requested visual acceptance or a redesign that needs a repeatable capture matrix, use [Visual Convergence](../../../tests/visual-convergence/README.md) at rendered review. Wait for all required criteria to pass. Codex Security remains a future checkpoint.
