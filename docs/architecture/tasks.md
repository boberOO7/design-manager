# Tasks

## Boundary

Tasks are project-owned work items. A task belongs to a work direction through
one stable project stage and has one
workflow status, an optional assignee, optional collaborators, milestone
deadlines, and an optional weighted checklist. Current task state drives project
progress; qualifying completion drives immutable productivity attribution.

## Stages and workflow

Projects own their configured stage list: legacy `stage_1`–`stage_4` keys and
`custom_<uuid>` keys. Each stage owns a direction and a semantic productivity role.
Stage keys remain unique across the project, preserving task/review/schedule APIs.
Immutable `kind` determines work versus additional behavior;
initial Stage 1–3 are work and Stage 4 is additional. Templates keep four source
stages. See [projects.md](projects.md) for configuration and deletion invariants.

| Board column | Stored status | Automatic overall progress |
| --- | --- | --- |
| To do | `todo` | 0% |
| In progress | `in_progress` | 0% on first pass; 70% when returned from review or Done |
| Internal review | `internal_review` | 80% |
| Client review | `review` | 90% |
| Done | `completed` | 100% |

`cancelled` remains a stored terminal status and is rendered with Done where
encountered, but the normal task UI does not expose task cancellation.

Each project stage may expose only a configured subset of columns. A status
change is valid only when its destination is enabled for that task's stage.
A completed direction makes its work-stage tasks read-only independently of the
parent project's status. Additional work retains the project's existing exception.
Task queries carry direction status for status authorization and drawer controls;
a DB trigger covers inserts, edits, deletes, templates and bulk writes.

Area-progress allocation is bounded by the direction's actual area. Credited work
cannot move to a different direction/accounting role; unstarted stages can be
organized between directions. Task lists/drawers include direction context when
the project has several directions. Recompletion restores the original credited
date and contributor rather than moving earned output to a later month.

## Authorization and mutation invariants

- Active studio administrators create tasks and manage eligible task details.
- Assignees may change status, in-progress production, and eligible checklist
  items on their own tasks. Collaborators do not receive assignee mutation rights.
- Assignees and collaborators selected by an administrator must be active members
  of the same project. Tasks may be unassigned.
- Archived-project tasks are read-only. On completed projects, `work` stage tasks
  are read-only while `additional` stage tasks remain creatable and writable.
- Task detail edits and collaborator replacement use one RPC to avoid partial
  membership or assignment state.
- Bulk status and stage-assignment operations use guarded RPCs and are
  administrator workflows.
- Completing productivity-bearing work requires an eligible active project
  member when an assignee is present.
- Administrators may correct `completed_at` on completed tasks to backfill
  historical work. The database rejects employee, open-task, null, and future
  completion-date edits and moves the active productivity attribution timestamp
  to the same Kyiv calendar date atomically.
- Status changes revalidate Projects, Dashboard, My Tasks, and Leaderboard;
  deadline or Calendar-facing changes must also refresh their consumers.

## Progress

- Status-derived progress is persisted by a database trigger so it is consistent
  across the board, forms, APIs, bulk moves, and refreshes.
- In-progress work without checklist items may use manual production from 0–100.
  It maps proportionally into the first 70% of overall task progress.
- An explicit manual override is stored separately and survives later status
  transitions.
- A non-empty checklist replaces the manual production display: completed
  checklist weight divided by total checklist weight determines production.
- Calculations retain precision; presentation rounds only after aggregation.
- `completed_area_m2` is task-area allocation and an input to area progress and
  completion-time productivity rules. It is not the legacy project-area log.

Project aggregation and attribution are described in
[productivity.md](productivity.md).

## Leadership review rounds

- Administrators assign an ordered `task_reviewers` sequence through the task's
  main Save action, atomically with its other fields, or the board context menu.
  Context-menu assignment applies the same sequence to the whole selected batch
  in one transaction through `bulk_configure_task_review`. An empty sequence disables
  review. `tasks.requires_review` and `tasks.reviewer_id` mirror whether reviewers
  exist and the first reviewer. Reviewers are active project members or active
  studio administrators with project access.
- Submitting from In progress enters the existing `internal_review` status and
  atomically creates a numbered `task_review_rounds` row and snapshots the ordered
  reviewers in `task_review_round_reviewers`. The round's stable UUID can be
  referenced by persistent review timer sessions; waiting duration is calendar
  time since submission and is never counted as tracked work.
- Existing Internal Review tasks without an open round can receive reviewers in
  place. Assignment creates the next numbered round and reviewer snapshot, without
  a status transition, and delivers the normal current-reviewer request notification.
- The current reviewer or studio administrator decides through `update_task_review`.
  Each approval records `approved_at` on that reviewer's snapshot and forwards the
  same open round to the next reviewer (`task_review_rounds.reviewer_id`). Only the
  final approval closes the round and advances to enabled client `review`, or
  `completed` when the stage omits client review. Rework at any step requires a
  comment, closes the whole round, and returns the task to `in_progress`.
  Resubmission starts the sequence again. Existing checklist, lifecycle,
  attribution, deadline, and scheduling guards still apply.
- Closed rounds retain reviewer, submission/completion timestamps, result, and
  rework context, including the sequence snapshot and earlier approvals.
  Resubmission creates the next round; stale round IDs and expected reviewer IDs
  cannot resolve a later round or step. Direct status and bulk moves cannot bypass an active
  review or move unapproved work beyond it. During an active round, administrators
  may reassign the pending sequence with an expected round/current reviewer;
  approved steps and their positions remain fixed. Reassignment records history
  and checkpoints the outgoing reviewer's timer without changing task status.
  The current reviewer can hand off their step to an eligible colleague. An
  eligible project member or studio administrator can also take it over. The
  round keeps its approved and later steps, and the configured sequence applies
  again on resubmission. A reviewer with a step in that round keeps their own slot.
  Main Edit/Save performs this reassignment atomically with metadata, before taking
  task locks. Single-task Board assignment uses the same guarded reassignment RPC.
  Review cannot be disabled and the stage cannot change during an active round.
- My Tasks exposes a personal review queue for the currently responsible reviewer,
  including administrators, ordered by submission time (oldest first). Administrators
  retain management access through project tasks. Queue
  entries open task details and support direct approval/rework. Project/stage groups
  with 2+ rounds are initially collapsed; single rounds remain ordinary rows.
  Ctrl/Cmd-click selects an exact subset within one project/stage and starts it
  through the same shared timer as whole-group actions.
  Reviewer steps derive Waiting/Active/Paused/Completed from persisted timer history.
  Active shared-group actions pause/account the frozen session before resolving
  its current reviewer steps through the same per-task workflow; later reviewer
  steps and newly queued rounds are excluded. Partial batches refresh the queue.
- The authenticated application shell shares one timer snapshot/clock between the
  global header, queue, and task details. The header links to the active round or
  project/stage group; timer changes notify other tabs and reload server state.
- `control_review_timer` starts/pauses one user-wide active session, protected by a
  unique partial index and reviewer advisory locks. A shared session freezes its
  round membership and tracks elapsed server microseconds once. Resume creates a
  new idempotent interval ID; `work_session_id` preserves one logical session across
  exact unfinished-membership resumes. Previous intervals remain historical. Approval/rework
  accounts and pauses the whole shared session before closing the individual step.
  Profile/membership/project eligibility loss pauses it in that transition transaction.
- `review_timer_daily` keeps exact date-split time and automatic minute baselines;
  `review_timer_buckets` conserves each fixed membership's equal whole-minute
  allocation (UUID order resolves remainders). Precision carried between membership
  shapes is separate from the group's own minutes and is never posted twice.
- Round submission and sequential reviewer handoff atomically create a private
  `task_review_requested` notification for the current reviewer (active recipients
  only; no self-notifications). A board bulk submission sends one request per
  reviewer, project and stage with the number of tasks assigned to that reviewer.
  Requests for multiple tasks link to the project/stage group in My Tasks; single
  requests link to the task. My Tasks shows pending work independently of read state.
- Each reviewer approval and return for rework notifies the task's executor and
  collaborators who still have project access. Client-review returns and task
  completion also notify them; actors and inactive recipients are excluded.
  Corrections notify their own executor. Every review round/step produces its own
  event, while stale retries and rolled-back decisions produce none. These events
  use the same in-app and opted-in Web Push delivery as other notifications.

## Corrections to completed tasks

`task_corrections` owns a separate `in_progress → internal_review → review → closed` cycle.
Reviewer approval follows the stage’s enabled statuses: client review when enabled,
otherwise closed when Done is enabled. Only explicit client completion closes a
cycle waiting in `review`; client changes can return it to work.
A partial unique index permits one active correction per task. Creators, current
assignees, optional deadlines and reviewer sequences are retained; authored
`task_correction_events` snapshot every change. Only administrators configure
reviewer sequences; the original task assignee/admin can create a correction,
and its assignee/admin can edit or submit it. Archived projects remain read-only.
Completed projects/directions can receive corrections without reopening production.

Corrections leave `tasks.status`, `completed_at`, progress and productivity untouched.
`task_review_rounds.correction_id` scopes existing sequential reviews, rework,
reviewer reassignment, notifications and review timers to the correction. Primary
approval history excludes these rounds. Board groups the same task by the active
correction’s operational status (In progress/Internal review/Client review), returning it to Done
after closure; the persisted task remains completed for progress and productivity.
A correction in work or client review is draggable by its assignee/admin, including
on completed production. Dropping work into Internal review submits it; dropping
client review into Done closes it, or into In progress returns it for changes. The
single-card column grip follows that same path. Correction drops cannot bypass
approval into Done or mutate primary task status; review resolution uses its
existing controls. Archived project corrections remain read-only.
My Tasks includes the same task for its correction assignee; Review includes the
correction's open round. The drawer holds the creation form and cycle histories.

`work_log_entries.correction_id` identifies correction work on the original task.
Review time derives that identity from its round; task time requires an assignee
whose recorded assignment overlaps the Kyiv work date. Existing Work Log totals,
review timers and reports count actual time without creating area or task credits.
The task time popover separates correction totals and individual cycles.

Only the administrator `update_task_correction(..., 'cancel_completion')` action
can deliberately leave Done and invoke snapshot invalidation. It requires no
active correction and retains existing primary task lifecycle/read-only guards.
Ordinary status moves, including bulk moves, cannot reopen completed tasks.

## Status history

- `task_status_periods` stores one row per visit to a workflow status, including
  To do. The open row's `entered_at` is the current-status start; closed rows
  retain `exited_at` for historical duration calculations.
- A database trigger closes and opens periods in the same transaction as every
  real task status change. Saving the same status creates no period.
- The migration backfills only unambiguous status events recorded by
  `project_activity`. A legacy task without trustworthy events has no open
  period, so its current-status age is unknown until its next transition.

## Checklists

- Checklist items contain title, completion, weight, and deterministic position.
- They are progress stages, not subtasks: no assignee, status, deadline, comments,
  notifications, child items, drawer, or My Tasks entry.
- Checklist editing is allowed only while the task is To do or In progress.
- Position is assigned on insertion and not user-reorderable.
- The shared database workflow trigger requires every checklist item resolved
  before entry into Internal review or any later canonical workflow status.
  The check also applies to bulk moves and reopened tasks. Status transitions
  never change checklist item completion or not-needed state.
- `tasks.checklist_template_id` records at most one assigned studio template.
  Drawer selection applies immediately through `set_task_checklist_template`: changing
  templates atomically replaces the checklist snapshot; clearing the assignment
  clears its items. Re-selecting the assigned template preserves item edits.
- Task creation and project-template copies retain the checklist template ID.
  Item snapshots remain editable and source-template edits do not rewrite them.
  Legacy imported/manual checklists retain their items with no inferred template ID.
- Checklist items start pending. Completed and not-needed items both count as
  resolved in weighted progress and status guards; their stored states stay distinct.

## Milestone deadlines

- `task_deadlines` stores at most one deadline for each canonical review/done
  milestone supported by the task-details RPC.
- Surfaces resolve the next unreached milestone as the active task due date.
- Task milestone deadlines project live into Calendar; Calendar does not copy
  them into `calendar_events`.
- Legacy `tasks.due_date` remains in the generated shape and some migration
  compatibility paths. New behavior should use the milestone model deliberately.
- Administrators may apply one configured workflow milestone and date to an
  exact same-stage task selection through one guarded atomic RPC. Other
  milestones on those tasks are preserved.

## Template working schedules

- Template tasks may carry a positive expected duration in Mon–Fri working days.
  Their dependency mode is order-following, independent, or custom direct
  predecessors in the same stage. Applying a template with a stage start date
  creates the task dependency graph and baseline start/due dates.
- `task_schedules` stores baseline and current dates separately;
  `task_schedule_dependencies` stores the copied task edges. Current dates move
  only forward through unfinished dependents when an internal-review deadline,
  the first actual entry into internal review, or elapsed time makes their
  predecessor's handoff later. Baseline dates, completed tasks, and tasks that
  have already reached internal review remain fixed. Earlier deadline edits
  do not pull dependents earlier.
- Open dependents stay blocked until their predecessors enter internal review. Blocked and
  stage-paused tasks do not contribute normal overdue counts. Schedule refresh
  runs before task, project, and Dashboard reads so an overdue unfinished
  predecessor cannot leave downstream current dates in the past. Closed
  work stages do not refresh after project completion; additional stages may.
- Administrators pause or resume a stage schedule independently of the project
  lifecycle. Resume shifts unfinished current dates by the paused working days;
  baseline dates remain fixed. Scheduled tasks remain in their applied stage.
- The first internal-review entry is the scheduling completion milestone and
  supplies the actual Kyiv date to dependent schedules. Its deadline completion
  remains historical through later review or reopening. Done remains the final
  workflow status.

## Board interaction

- Stage headers expose an admin structural editor for names, areas, checklist
  templates, additions, duplicates, and deletions. `save_stage_task_structure`
  commits the batch atomically under existing RLS and checklist/workflow guards.
  `tasks.stage_position` preserves the displayed order within each project stage;
  the Board keeps that order when it groups tasks into status columns. New tasks
  append by default, while the structural editor can place duplicates beside
  their source. Schedule `sort_order` remains a separate dependency sequence.
  Duplicates keep description, area, weight, and pending checklist structure;
  assignment, status, deadlines, schedules, manual progress, and history start fresh.
- The project Board is the primary task workspace. Details and Team remain
  secondary project views. My Tasks reuses the same task drawer in place; its
  explicit project action deep-links to the task, expands its stage, opens the
  drawer, and scrolls the board card into view.
- Whole-card pointer and keyboard drag moves status. Database writes occur only
  after a completed drop into a different column.
- Manual ordering within a status column is not persisted.
- Collapsed stages keep their headers, counts, progress, and board-owned task
  state. Cards and drag/drop registrations unmount after the collapse transition
  (after an active drag ends when necessary); expanding restores them from local
  state without a read. A drop into a stage collapsed during the drag is ignored.
- Rejected optimistic moves restore prior task/project state and surface the
  failure.
- Ctrl/Cmd-click builds a same-stage task selection. Escape, an empty board
  click, stage collapse, project navigation, or a completed selected-task move
  clears it.
- Right-click keeps an already-selected batch or replaces it with the clicked
  task, then exposes exact-selection assignment, milestone deadline, and move
  actions. Assignee/deadline changes keep the selection available for chaining.
- Dragging a selected task moves the selected batch through the same guarded
  bulk transition as the context-menu move; dragging an unselected task retains
  the existing single-task transition path.

## Task read ownership

Dashboard loads summary/progress fields with checklist weights/completion and
profile-visible collaborator IDs. Its limited task list opens full details through
a guarded read-only action using the existing single-task loader and completion
history. Loading failures can retry; closed/superseded reads cannot reopen a drawer.
The admin workload view bulk-loads open status periods for current-status age and
recent-focus ordering. Unknown legacy ages stay blank; task drill-in uses the
existing project task deep-link and drawer.

Project Board retains full tasks. Details, Team, and Activity use the existing
progress-query field set and the same progress/health helpers. Their reads exclude
checklist text, people profiles, descriptions, and deadline completion history;
active deadlines are selected before removing milestone rows from context props.

## Daily Work Log

Daily Work Log (`/api/work-log`, `src/data/queries/work-log.ts`) stores positive
whole minutes in `work_log_entries` by user, Kyiv work date, task, and optional
specific review round/correction cycle. The guarded `save_daily_work_log` RPC resolves the actor's
single active membership and atomically edits their day; RLS reads are self/admin.
Existing entries stay editable after project access changes. Task suggestions are
limited to the user's assigned/collaborating tasks: daily activity (including
checklist/progress edits), workflow changes, and active In Progress tasks even
without daily activity. Automatic review suggestions require timer activity,
recorded time, or same-day resolution; untouched waiting reviews are excluded.
Manual addition searches eligible tasks, assigned review rounds, and correction
history separately from the daily editor response. The picker pages results,
including visible historical tasks. Timer reads, pauses, and decisions
checkpoint time across Kyiv date boundaries into the same editable entries.
`get_work_log_timer_snapshot` atomically captures totals and automatic baselines;
saves merge later timer deltas instead of overwriting them.
Automatic timer writes never create or submit `work_log_days`. Explicit daily
submission and the existing weekly/statistics aggregations remain separate.
The day timeline projects participating Calendar events and the caller's approved
time off into read-only Kyiv-day blocks. Work makeup leaves time available for
logging tasks. In the editor, new placements avoid fixed blocks, existing task
intervals and lunch. The Work Log API rechecks those conflicts when interval
bounds change and accepts saved intervals with their original bounds.
The existing calendar duration calculation stays independent of timeline placement.
Standard-day minutes live on `studios`
(default 480), with an admin-guarded setter; no overtime calculation is attached.

## Canonical sources

- `src/types/tasks.ts`
- `src/lib/task-stages.ts`
- `src/lib/task-workflow.ts`
- `src/lib/task-deadlines.ts`
- `src/lib/checklist-autosave.ts`
- `src/lib/task-collaborators.ts`
- `src/lib/validation/task.ts`
- `src/data/queries/tasks.ts`
- `src/data/mutations/task-status.ts`
- `src/data/mutations/task-progress.ts`
- `src/data/mutations/task-edit.ts`
- `src/app/(app)/projects/[projectId]/task-actions.ts`
- `src/app/api/tasks/` and project bulk-task Route Handlers
- Task, checklist, collaborator, deadline, stage, and progress migrations in
  `supabase/migrations/`
