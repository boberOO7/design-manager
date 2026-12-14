# Productivity and progress

## Separate concepts

| Concept | Mutability | Purpose |
| --- | --- | --- |
| Task progress | Current | How far the task has moved through production and review. |
| Stage/project progress | Derived current state | Aggregation of eligible task progress. |
| Project health | Derived current state | Operational risk from lifecycle, deadlines, overdue work, and priority. |
| Productivity attribution | Frozen completion snapshot with voiding | Earned conditional area, contributor and reporting date. |
| Leaderboard | Derived projection | Period view over active eligible attribution rows plus configured bonuses. |

Completion identity and date come from attribution history, not `updated_at` or
current membership. Ordinary scope, coefficient, roster and studio-share changes
never rewrite earned credit.

## Project progress

- Non-deleted `work` stages contribute through positive integer stage weights;
  hidden stages still contribute. `additional` stages do not.
- Initial weights 1/2/2 preserve Stage 1–3 shares of 20/40/40. New work stages
  default to weight 1. Deletion renormalizes the remaining weights. No work
  stages means zero overall progress.
- Each work stage independently selects Equal, Area, or Weighted task
  aggregation through `project_task_stage_columns`.
- New standard Interior stages copy Equal/Area/Equal from the studio direction
  preset. A selected task template supplies its own `stage_progress_methods`,
  with Equal for missing entries; without a task template, the direction preset
  supplies them. Arbitrary stages default to Equal. These are creation snapshots:
  template/preset edits and applying more template tasks never replace existing
  stage methods or administrator overrides. Additional-stage semantics stay unchanged.
- Cancelled tasks are excluded. Empty/zero-weight aggregations resolve to zero.
- Precision is retained in domain calculations; UI presentation rounds the final
  values.
- Project health is separate and derived, not stored.

See [tasks.md](tasks.md) for task-level progress rules.

## Attribution ledger

`productivity_attributions` is append-oriented audit history. Active totals use
rows without `voided_at`.

- A qualifying completion transition creates an attribution row. Area, direction,
  accounting role, source area/coefficient, contributor and completion date are
  snapshots. Migration only adds context to prior rows without changing their
  earned amount, contributor or date.
- An administrator correction to a completed task's authoritative
  `tasks.completed_at` date updates the active attribution timestamp in place so
  period reporting follows the corrected Kyiv calendar date. It does not change
  contributor, stage or area snapshots. This explicit correction remains distinct
  from ordinary metadata/scope edits.
- Completed-task corrections leave the task and its productivity snapshot unchanged,
  including area, contributor, completion period and completed-task count. Their
  time is ordinary Work Log time in the actual executor’s work period.
- Only explicit administrator cancellation of completion voids the active row;
  ordinary status moves out of Done are rejected. Recompletion reactivates the same latest task
  snapshot, retaining its owner and original Kyiv completion date in both task
  and ledger. It neither duplicates credit nor shifts earned area between months.
- Contributor ID, name, and professional title are snapshots. They are not
  foreign keys whose later deletion or membership change rewrites history.
- The ledger retains the task title at completion. The Leaderboard uses the
  current title when available and the snapshot for historical detail. Older
  credits without a recoverable title use a generic history label.
- Task and project deletion do not erase completed-work history or release earned
  production allowance. Reusing a historical task UUID in another project is rejected.
  Studio deletion is the tenant-wide deletion boundary.
- Whole-project fallback credit is legacy audit history and no longer created.
  Stage-accounting backfill voids fallback rows from active totals.

## Stage accounting

- Direction `equivalent_area_m2` is generated from primary actual area × factor
  plus each optional `area_components` actual area × its own factor. Components
  extend the direction's design allowance; they do not replace the primary factor.
  Coefficients are not constrained by a direction name/type. Zero-area legacy or
  internal projects retain zero scope. New directions require positive area.
- Stage `productivity_role` is `initial`, `final`, `visualization`, or `none`.
  Legacy keys retain their original roles; custom stages have explicit roles.
  Labels, display order, visibility and progress weights do not define credit.
- Interior methodology remains: `initial` receives the studio's configured share
  (default 20%), `final` the remainder, and visualization task areas are credited
  separately. Design shares use the full equivalent area, including components.
  There is deliberately no
  combined cap that consumes visualization credit from design work.
- Facade gives `initial` design and `final` drawings separate allowances of 100%
  of the direction's equivalent area, including components. A Facade template
  containing only the first two work stages creates them as `initial` and
  `final`. Without a template those two roles come first, followed by a
  `visualization` stage that retains task-area credit.
- Multiple stages with the same direction/role share one allowance. On first
  completion, remaining allowance after latest historical task snapshots
  (including reopened/deleted tasks) is divided equally among current noncancelled
  tasks with `include_in_productivity` enabled and without history. Earned snapshots
  stay fixed. Changes to scope, shares, or tasks affect only the remainder, floored
  at zero if old credit exceeds the new scope.
  Design attributions snapshot additional scope in `source_components`; later
  direction edits never restate earned area or its source snapshot.
- `visualization` snapshots task `completed_area_m2` × direction coefficient;
  `none` records count-only completion. No whole-project/direction completion
  creates additional area. `project_stage_productivity_budgets` and
  `tasks.productivity_area_m2` remain legacy data, not current allocation inputs.
- An administrator can disable `tasks.include_in_productivity` on open or
  completed tasks. Before first completion it excludes the task from allocation
  and the completion records zero area. After completion the exclusion is
  recorded on the attribution and applies to Leaderboard totals and the live
  piecework basis. Completion counts, original area and attribution dates are
  preserved. For pooled `initial` and `final` roles, an explicit toggle distributes
  excluded original area equally among eligible tasks still in the same
  direction and role, including recorded and pending work. Any share for pending tasks is awarded
  as those tasks finish; actual-task-area visualization has no shared allowance.
  The effective credit is the original plus the redistributed share, or zero
  for excluded rows. Re-enabling recomputes the released pool. Exclusion and
  redistribution survive reopening and deletion. Confirmed payroll revisions
  and recorded payments use the existing Finance confirmation workflow.
- Unassigned productivity-bearing completion is allowed only where current
  database rules can safely create no contributor attribution; assigned work
  must resolve to an active project member.
- The admin-only `get_direction_productivity_workload` RPC projects the same
  remaining allowance and frozen reopen snapshots for Dashboard workload.

## Leaderboard

- Periods are month, quarter, year, or an inclusive custom month range, bounded
  in `Europe/Kyiv` with an exclusive first-of-next-month end. Custom ranges use
  the same aggregation and compare with the immediately preceding equal number
  of calendar months. URL state uses `period=custom&from=YYYY-MM&through=YYYY-MM`.
- Active rows are grouped by snapped contributor and ordered by credited area,
  completed task count, name, then stable ID. Equal totals share rank.
- Active eligible professional members may appear with zero totals.
- Credited m², the Leaderboard, and attribution rows are admin-only. The legacy
  `studios.leaderboard_visible_to_employees` setting no longer grants access.
  Employees do not load or display personal dashboard credited-area metrics.
- `projects.include_in_productivity` controls credited leaderboard area in all
  periods. When disabled, its attributions contribute 0 m² while qualifying
  task events still count. Toggling it does not rewrite ledger area or budgets.
- Administrator-configured bonus rules are a presentation/reporting layer over
  the base totals; inspect `leaderboard_bonus_rules` and its query/helpers before
  changing calculations.

## Work Log time

- Daily submission (`work_log_days`) is independent of duration, including saved
  zero-hour days. Task, review, and admin-only internal rows share the atomic save
  RPC, selected work date, and daily/weekly summaries.
- Day timeline intervals belong to task, review, or admin-only internal rows.
  They are included in each row's canonical minutes. Saving a review merges
  timer minutes accrued since the editor's snapshot.
- Lunch reserves time on the day timeline and contributes zero worked minutes.
  Breaks may total up to 60 minutes per day. The studio lunch is an editable
  default for unsubmitted days. An explicit interval list overrides it, including
  on first save. Later settings changes do not rewrite submitted days.
- `work_log_entries.internal_activity_type` identifies internal work without a
  task, review round, project, or Calendar event: `team_walkthrough` or
  `studio_work`. Both share the Internal work statistics category; future types
  require extending the constraint and application labels.
- Internal minutes enter employee/team time totals separately, without task/m²
  credit or project direct-labor attribution. They enter the existing labor
  normalization denominator, like internal-project time, without project shares.
  RLS hides internal rows from
  non-admins, including after demotion; ordinary saves preserve hidden history.
- Automatic task suggestions require current participation and actor-owned
  workflow or explicit progress activity. Effective completion dates suppress
  mismatched historical work; creation and metadata edits do not prove labor.
  Open In Progress tasks remain useful today; past dates require status history.
- Review suggestions use actor-specific decisions or timer history, never
  assignment or approval timestamps alone. Ambiguous older edits/decisions stay
  manually addable; saved historical entries remain independent of suggestions.
- Review statistics separate resolved reviewer steps from completed work sessions.
  Steps count on each approval/rework date, including approvals in open rounds.
  A logical `review_timer_sessions.work_session_id` counts once when all its tracked
  members finish; pause/resume interval rows do not multiply it. Shared time remains
  attributed by reviewer and round, without task-completion or m² credit.
- Calendar time retains its existing source and separate statistics. Internal
  activity logging does not create or copy Calendar time.
- Team Activity includes completed timed Calendar occurrences by their semantic
  participant roles, with recurrence overrides and Kyiv day boundaries. Work Log
  and Team Activity require accepted invitations for RSVP event participation
  (including the creator); later acceptance updates past event dates. They share
  `calendar-work-time.ts`: all-day work events contribute
  480 minutes per completed working date, excluding weekends, studio days off,
  full-day leave and dates before joining. Concurrent Calendar events count once
  in daily totals; a full-day event covers that day's timed Calendar activities.
  Work-makeup events require explicit Work Log submission even on non-working
  dates, but do not automatically add worked hours. Partial leave does not turn
  an entire weekday into work outside the schedule.

## Current unresolved boundary

`project_area_progress` and `project_members.assigned_area_m2` remain in the
schema and legacy project-summary path, but the current product has no complete
write workflow for project-area progress or workload allocation. Do not merge
that legacy model into task-derived progress or attribution without a product
decision and migration plan.

## Canonical sources

- `src/lib/project-progress.ts`
- `src/lib/productivity.ts`
- `src/lib/leaderboard-access.ts`
- `src/lib/leaderboard-bonus-rules.ts`
- `src/data/queries/project-progress.ts`
- `src/data/queries/dashboard.ts`
- Leaderboard queries in `src/data/queries/index.ts`
- `src/data/queries/leaderboard-bonus-rules.ts`
- `src/app/(app)/leaderboard/`
- Productivity, stage-budget, project-stage, and bonus-rule migrations in
  `supabase/migrations/`
- `src/lib/productivity*.test.ts` and leaderboard query/migration tests
