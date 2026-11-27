---
name: studioflow-autopilot
description: Apply Autopilot Lite with StudioFlow's domain rules, review gates, and validation adapters when explicitly invoked.
---

# StudioFlow Autopilot adapter

Read the user-level `$autopilot-lite` skill at `~/.agents/skills/autopilot-lite/SKILL.md`. Use its workflow with [StudioFlow's rules](../../../AGENTS.md).

- For risky architecture changes, financial logic, migrations, or authorization, use [StudioFlow Review](../studioflow-review/SKILL.md) before implementation.
- Use that reviewer on the diff for the same risks, material historical-data or cross-domain risks, and when independent review is requested.
- For requested visual acceptance or a redesign that needs a repeatable capture matrix, use the [StudioFlow Visual Convergence adapter](../../../tests/visual-convergence/README.md).
