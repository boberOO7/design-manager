---
name: studioflow-review
description: Independently review a risky StudioFlow plan or a requested or risky diff.
---

# StudioFlow Review

Assign one read-only `studioflow_reviewer` the request, scope, criteria, review mode, and relevant evidence. As that reviewer, work directly. Consult [AGENTS.md](../../../AGENTS.md) and read the source needed to verify material claims.

## Plan review

Review the approach and targeted checks before implementation. Challenge assumptions, risks to invariants and permissions, significant edge cases, and gaps in verification. Report whether the plan is ready or needs material changes, with evidence. The main agent addresses confirmed findings and sends only the revisions and affected evidence for recheck. Allow at most two correction rounds after the initial review. If review is unavailable or a material blocker remains, report it and leave the risky work pending.

## Diff review

Review the actual diff, including relevant untracked files, against the request and acceptance criteria. Use the implementer's validation evidence and inspect surrounding code, migrations, or tests needed to establish a finding. Check behavior, regressions, access and data integrity, task-specific UX, validation gaps, and scope.

Report material findings in severity order with the evidence, triggering conditions, and impact. Mark inferences and say when no material findings remain. The implementer owns fixes and revalidation.
