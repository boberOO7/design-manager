# StudioFlow

Stack: Next.js 16 App Router, TypeScript, Supabase, Tailwind, pnpm.

## Execution priority

Optimize for the smallest correct implementation and validation path.

Default to direct inspection of the relevant current code.

Architecture-document sweeps, specialized skills, external research, browser
automation, broad validation, production builds, and documentation updates
are opt-in.

Use them only when required by the task or when they materially reduce relevant
uncertainty.

Do not invoke tools, skills, documentation, or additional validation merely to
be thorough.

Do not broaden a scoped task because nearby code could also be improved.

Do not invent new product rules, prioritization schemes, thresholds, quotas,
heuristics, or business behavior to complete an implementation. Reuse existing
domain rules and established product patterns. If a genuinely unresolved choice
materially affects behavior, surface it instead of silently deciding.

When the user's requested outcome is clear, proceed with the work instead of
stopping to ask for confirmation.

Use reasonable assumptions for routine implementation details. Ask a question
only when missing information could materially change the result.

For reversible, read-only, investigative, or already-authorized work, continue
autonomously.

## Working rules

- Коли зміна додає або суттєво змінює продуктову можливість, перевір її вплив
  на MCP read/write coverage. За необхідності актуалізуй контракти інструментів,
  дозволи, підтвердження дій, релевантні тести та
  [Coverage Matrix](docs/integrations/studioflow-mcp-read-coverage.md).
  Нові чутливі можливості не відкривай автоматично. UI-only зміни не потребують
  MCP-аудиту.
- Prefer Server Components. Use Client Components only when browser APIs,
  hooks, forms, local interaction, or optimistic state require them.
- Reuse existing types, Supabase clients, components, and established project patterns.
- Keep browser, server, and privileged Supabase clients separate.
- Use `resolveActiveStudioMembership()` as the canonical tenant/role source and
  `auth.getUser()` for verified authentication.
- Never introduce authorization based on `getSession()`, mock identity,
  descriptive profile metadata, or hidden UI state.
- RLS, explicit grants, constraints, and guarded RPCs are the security boundary.
- Never expose a Supabase secret/service key to browser code.
- Do not edit applied migrations. Represent every later schema or RLS change in
  a new migration.
- Never push migrations or modify remote data without explicit confirmation.
- Do not hand-edit `src/types/database.types.ts`; regenerate it when the local
  schema or generated database contract actually changes.
- Do not use `any`, `@ts-ignore`, unsafe assertions, or duplicate domain types
  unless there is a clearly justified and documented exception.
- Preserve the existing visual design unless redesign is explicitly requested.
- For interactive UI state/layout transitions such as expand/collapse, drawers,
  panels, stage focus, tabs, and show/hide states, preserve or add short, subtle
  transitions by default (~160–220ms) unless instant feedback is functionally
  preferable.
- Prefer CSS/native transitions for simple motion.
- Avoid abrupt layout jumps, bounce, scale-heavy motion, opacity dimming that
  hurts clarity, or animations that move surrounding content unexpectedly.
- Preserve localization behavior and existing translation patterns.
- Prefer the narrowest relevant implementation change over broad refactors.

## Validation budget

Validation must match the risk and scope of the change.

The main agent coordinates validation that shares a local Supabase instance or
E2E environment. Run conflicting operations in sequence, including migrations,
resets, fixture setup and teardown, and tests that share data or server ports.
Confirm the previous operation and cleanup have finished before starting the
next. Wait for an active run on the same resources or report the conflict.

Typical defaults:

- Small UI/copy/style fix:
  - TypeScript only when the changed code makes it relevant
  - no browser automation by default

- Local interaction/UI behavior:
  - relevant TypeScript validation
  - do not run Playwright or start a separate dev server by default
  - if an already-running local app is readily available, a quick
    manual/interactive check may be used without changing the environment
  - use automated browser/E2E validation only when the task explicitly requests
    it or the behavior cannot reasonably be validated otherwise

- Local domain logic:
  - focused unit/domain tests for the changed behavior

- Database/schema/RLS/RPC:
  - focused migration/domain/security validation for the changed invariant
  - TypeScript when generated or application contracts changed

- Large cross-domain feature:
  - broader validation only where the integration risk justifies it

Do not automatically run:

- full lint
- full unit suite
- full database suite
- full Playwright suite
- screenshot matrices
- production builds

unless the task genuinely requires them.

Do not write tests for reversible, low-impact changes when those tests would
merely mirror the implementation.

Carry forward each check's command, result, and relevant working-tree and
environment state, including dependencies, configuration, or services that
affect it. Use changes to those inputs to identify which checks need to be
rerun. Broaden validation only for a concrete risk or unresolved question.

Browser automation is opt-in validation.

Do not start a new Next.js dev server, Playwright web server, or separate browser
test environment solely to validate ordinary UI work unless the task explicitly
requires automated browser/E2E coverage.

If requested validation is blocked by an unrelated `.next` lock, existing dev
server, unavailable local service, stale unrelated fixture, unrelated database
constraint, Docker problem, or other environment issue, make one reasonable
attempt to verify that the blocker is unrelated, then report it and stop.

Do not modify fixtures, dev-server state, ports, Docker state, unrelated test
infrastructure, or unrelated application code solely to make optional validation
run.

Existing unrelated validation failures should be reported, not fixed as part of
a scoped task.

## Source of truth

Documentation is a navigation and reasoning aid, not the implementation authority.

Use this precedence when sources disagree:

1. current migrations, constraints, grants, RLS policies, and focused tests
2. current generated database types and implementation
3. `docs/architecture/*`
4. `docs/product-spec.md`

If documentation conflicts with current implementation, verify the implementation.

Update documentation only when the completed change makes stable documentation
materially incorrect or changes an architectural/domain invariant.

## Context routing

For narrow changes where the owning implementation is already identifiable,
inspect those files directly.

Use architecture documentation when:

- the owning domain is unfamiliar;
- the task crosses meaningful domain boundaries;
- an architectural invariant is relevant;
- current implementation alone does not make the intended contract clear.

For unfamiliar, cross-domain, or architectural work, start with
`docs/architecture/overview.md`, then read only the relevant owning reference.

| Change | Relevant reference |
| --- | --- |
| Auth, membership, visibility, authorization, RLS | `docs/architecture/permissions.md` |
| Project lifecycle, metadata, team, templates, activity | `docs/architecture/projects.md` |
| Task stages, workflow, checklists, deadlines, collaborators | `docs/architecture/tasks.md` |
| Progress, attribution, productivity, Leaderboard | `docs/architecture/productivity.md` |
| Events, time off, recurrence, Google Calendar | `docs/architecture/calendar.md` |
| Team, Administration, contractors, Office, notifications | `docs/architecture/studio-operations.md` |
| Tables, functions, triggers, migrations, generated types | `docs/architecture/database.md` |
| Product scope, vocabulary, product-level non-goals | `docs/product-spec.md` |

Before editing, inspect only what is needed to establish the current contract:

- relevant implementation;
- latest relevant migrations when database behavior is involved;
- focused tests when they define expected behavior;
- nearby patterns when introducing or changing an interaction or abstraction.

Do not load unrelated architecture documents for additional context.

## Skill routing

Use specialized skills when their guidance materially helps.

| Skill | Use when |
| --- | --- |
| `$supabase` (user skill) | Schema, migrations, RLS, RPCs, or Supabase/Postgres diagnostics |
| `$impeccable` (user skill) | Intentional UI design or a targeted design, critique, audit, or polish pass. Use the relevant playbook and keep automatic detector hooks off. |
| `$gsap-core` (user skill) | Implementing or debugging GSAP motion |
| [Brand](.agents/skills/brand/SKILL.md) | Brand identity, voice, or brand-system work |
| [Slides](.agents/skills/slides/SKILL.md) | Presentation work |

When using `$autopilot-lite` in StudioFlow, apply the project-specific review
triggers and capture adapter from [StudioFlow Autopilot](.codex/skills/studioflow-autopilot/SKILL.md).

Use CSS/native transitions for simple motion.

## External research

Do not use external web research for repository-local StudioFlow behavior when
the answer can be determined from current code, migrations, tests, local
documentation, installed code/types, or git history.

Use external sources only when current external information is necessary, such as:

- current third-party API or library documentation;
- behavior not determinable from installed code or types;
- a version-specific external integration issue;
- an explicitly requested comparison or research task.

## Database workflow

Use the full database workflow only when the task changes database schema, RLS,
grants, constraints, triggers, RPC contracts, or persisted domain behavior.

When applicable:

1. Inspect the current database implementation and latest relevant migrations.
2. Preserve migration history; create a new migration for later changes.
3. Preserve tenant boundaries, grants, RLS, constraints, and guarded RPC patterns.
4. Apply and validate the specific change locally when the local Supabase
   environment is normally available.
5. Regenerate `src/types/database.types.ts` only when the generated database
   contract changed.
6. Run focused migration/RLS/domain tests for the invariant actually changed.
7. Run relevant TypeScript validation when application/generated contracts changed.
8. Update architecture documentation only if a stable invariant or domain
   relationship materially changed.

Do not repair unrelated Docker/Supabase environment problems solely to complete
optional validation.

Do not run broad database regressions for unrelated UI/application changes.

Do not infer remote deployment state from repository files alone.

## Temporary artifacts

Store StudioFlow screenshots, previews, validation logs, reports, and other
temporary test artifacts in this checkout's gitignored `tmp/`. Use a named
task directory for previews and Playwright's `testInfo.outputPath()` for
per-test captures. Playwright results and reports use `tmp/playwright/`, and
Vitest coverage uses `tmp/coverage/`.

Before launching a browser or a script, confirm which checkout owns the test,
set its working directory explicitly, and resolve any output path against that
checkout. Pass the checkout and absolute artifact directory to delegated
agents. Use the owning project's directory for Smart Intake and other
cross-project work. Link to requested previews and retain them until the user
asks for cleanup. Local database snapshots have their own lifecycle.

After successful validation, remove disposable artifacts created for the run,
such as intermediate screenshots, redundant reports, and scratch logs. Keep
the evidence needed to reproduce or review the result, active baselines,
requested deliverables, and user files. Keep diagnostic artifacts while they
are needed for unresolved failures. If ownership or ongoing use is unclear,
retain the file. Apply cleanup to identified files or run directories.

Graphify has been retired from StudioFlow. Do not run it, restore its hooks or
CLI, or generate or refresh its artifacts.

## Documentation maintenance

Update documentation only when a completed change affects stable information
future implementation work depends on, such as:

- architecture or important cross-domain data flow;
- business/domain invariants;
- permissions or security rules;
- persisted concepts;
- stable product behavior that would otherwise become materially misdocumented.

Do not update documentation for styling, copy, local interaction fixes, small
implementation refactors, temporary details, obvious code structure,
validation-only changes, speculative roadmap items, or unverifiable remote
deployment state.

Keep documentation concise, retrieval-oriented, and optimized for future
coding-agent use.

## Subagents

Use `code_mapper` when a task requires tracing existing behavior across multiple
files, layers, or data flows before making a change.

Good uses include:

- finding the real execution path behind a bug;
- tracing UI → server action/query → database;
- understanding unfamiliar existing behavior;
- locating where a cross-cutting feature is implemented.

Do not use `code_mapper` for small, obvious, local changes where the relevant
file and implementation are already clear.

Give each agent a distinct question or phase. Parallelize delegation when the
work is independent. Use the `code_mapper` map in the main thread. Verify
critical claims and inspect the code you will change before making implementation
decisions. Read further where ownership or an invariant is unclear. In
independent reviews, inspect the actual diff and verify critical invariants
directly.

Keep delegation proportional to the task. Do not spawn subagents when the main
agent can resolve the task quickly.
