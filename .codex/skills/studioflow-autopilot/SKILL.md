---
name: studioflow-autopilot
description: Carry an explicitly invoked StudioFlow change through acceptance, focused validation, and review when warranted.
---

# StudioFlow Autopilot

Use only when invoked as `$studioflow-autopilot`. Define acceptance criteria from the request, then implement and validate the change under [AGENTS.md](../../../AGENTS.md).

- For unfamiliar execution paths, use `code_mapper` when a separate investigation can resolve a concrete question.
- For an intentional redesign or new visual surface, obtain a design contract from `design_director` before implementation. Afterward, ask `visual_reviewer` to inspect rendered states at relevant widths. Use the applicable [Impeccable playbook](../../../.agents/skills/impeccable/SKILL.md) when needed.
- For risky changes involving permissions, Finance, the database, historical integrity, or cross-domain behavior, run [StudioFlow Review](../studioflow-review/SKILL.md) on the actual diff. Apply the same review when the user requests independent review. Fix confirmed findings and rerun the affected checks.

Use a Codex Goal for long-running work when available and authorized. Finish when acceptance criteria, required checks, and applicable review pass. Use the diff and targeted evidence to classify failures. For fixture teardown failures, assess residual data and contamination of later checks before treating them as unrelated. Report confirmed pre-existing failures or optional check limitations. Leave required validation and unresolved data-safety issues open until addressed.
