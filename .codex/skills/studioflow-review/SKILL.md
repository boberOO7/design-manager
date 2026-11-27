---
name: studioflow-review
description: Independently review a risky StudioFlow plan or a requested or risky diff.
---

# StudioFlow Review

Use the shared procedure at `~/.codex/workflows/independent-review.md` with one read-only `studioflow_reviewer`. As that reviewer, work directly. Consult [AGENTS.md](../../../AGENTS.md) and the owning sources needed to verify material claims.

Apply StudioFlow's domain rules, especially tenant and role boundaries, grants and RLS, historical data and financial integrity, and test-fixture cleanup where relevant. Use the project's sources of truth and focused validation.

For risky plans, allow at most two correction rounds after initial review. If independent review is unavailable or a material blocker remains, leave the risky work pending and report the missing evidence.
