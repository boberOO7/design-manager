---
name: studioflow-review
description: Independently review a StudioFlow diff when requested or when Autopilot reaches a risky change.
---

# StudioFlow Review

Assign the diff to `studioflow_reviewer` with the original request, acceptance criteria, scope, and validation evidence. If you are that reviewer, work directly in read-only mode.

Inspect the actual diff, including relevant untracked files, against the request and [AGENTS.md](../../../AGENTS.md). Open surrounding code, migrations, or tests as needed to establish a finding. Check behavior, regressions, access and data integrity, task-specific UX, validation gaps, and scope.

Return material findings in severity order with file and line, the conditions that trigger the issue, and its impact. Mark inferences and say when no material findings remain. The implementer owns fixes and revalidation.
