# StudioFlow MCP Read Coverage 2.0

## Scope and baseline

The baseline is the catalog in `756240e` on `main`, comprising nine tools for all
connected roles and `team_productivity` for administrators. The matrix tracks
capabilities users can actually exercise, including role-restricted views. A
row is Covered only when a verification scenario exercises the stated contract.
Partial identifies a material gap. Missing identifies an undeveloped capability.
Excluded records a release boundary and its reason.

## Discovery matrix

| Product capability and source | Baseline | Release contract to verify |
| --- | --- | --- |
| Tasks / My Tasks — personal visible work including collaboration and open corrections (`tasks.ts`, `get_personal_task_ids`) | Partial · `list_my_tasks` lists compact rows | Server-side search and filters, preserve personal scope |
| Tasks / Project Board — visible tasks across projects, assignment, workflow/status, stage, deadline and historic completion (`tasks.ts`, `task-deadlines.ts`) | Missing | RLS-aware task search and active/historical filters |
| Task drawer — description, project, assignment, collaborator, stage/checklist and schedule context (`task-payload.ts`, task detail routes) | Missing | Task detail with related collections on demand |
| Task drawer — comments, corrections, review rounds, checklist items, time and recorded status history (task APIs, Work Log) | Missing | Task-bound pages and canonical recorded measures |
| Projects / Archive — active portfolio, archived projects, name/code/role filters (`projects`, `archive`, project routes) | Partial · `list_projects` active list | Search visible portfolio and administrator archive |
| Project workspace — details, workflow directions/stages, team, progress, open work and overdue indicators (`project-progress.ts`, `project-members.ts`) | Partial · `project_health`, limited task sample | Role-scoped detail using canonical progress and link to related tasks |
| Project workspace — recorded changes, dates and event identifiers (`project_activity`) | Partial · `list_project_changes`, bounded manual windows | Retain manual review semantics, document historical limits |
| Team — directory, active/former members, role-visible profile and work (`/team`, `employee-profile.ts`) | Missing | Directory and operational member detail |
| Calendar — visible schedule, events, recurrence/overrides, deadlines/plan history, availability and studio days off (`calendar.ts`, `calendar-tasks.ts`, Calendar APIs) | Partial · `list_calendar`, bounded current date window | Filtered streams and event details, honor audience and calendar visibility |
| Time-off — own requests, administrator decisions/status, sanitized approved colleague availability (`time_off_requests`, Calendar/Administration) | Missing | Date/status filters and approved availability; no private HR fields |
| Work Log — saved own entries, project/task/review attribution, admin-visible breakdown and date periods (`work-log.ts`, Work Log API) | Partial · `list_work_log`, `personal_productivity` | Saved entries and grouped totals by date, user, project and task with UI-equivalent scope |
| Work Log — derived calendar time, live work estimates and history (`task-work-time.ts`, `work-log.ts`) | Missing | Assess separately from saved time; honor source visibility |
| Statistics & Productivity — production, population/period comparisons, active work and availability (`/statistics`, `/leaderboard`, `productivity-attributions.ts`, `team-activity.ts`) | Partial · `team_productivity` for admins, `personal_productivity` for saved time | Canonical roles and periods; project/task and comparison context where retained |
| Notifications — recipient inbox, read state, pagination, deep links (`notifications.ts`, header bell) | Partial · `list_notifications`, selected types and limited fields | Paginated work inbox; preserve exclusions and current target visibility |
| Dashboard — personal priorities and role-aware production/deadline signals (`dashboard.ts`) | Partial · `daily_briefing` | Cover agreed operational signals through the owning domain tools |
| CRM — leads, contacts, proposals, recruiting/candidates and history (`/crm`, `crm.ts`) | Excluded | Prospect and recruiting data outside the release |
| Finance — accounts, ledger, planning, project economics, payroll, trips, reporting (`/finance`, Project Finance) | Excluded | Financial data outside the release |
| Employee submissions, project surveys and feedback analytics, employment details, internal HR notes and compensation (`/submissions`, `/feedback`, `/survey`, `employee-profile-*`) | Excluded | Private submissions, survey responses and confidential personal data |
| Office / Equipment — workspace, office assignments, maintenance, history and links (`/office/*`) | Excluded | Office and equipment explicitly outside the release |
| Contractors — contacts, categories and profiles (`/contractors`) | Excluded | Separate external-contact directory outside the eight agreed work domains |
| Administration and Templates — invitations, configuration, reusable project/checklist templates and direction presets (`/admin`, `/projects/templates`) | Excluded | Setup and administrative reference data, distinct from active project structures and operational time-off views |
| Account, AI connections, Google sync, auth/legal and uploads (`/settings/ai-integrations`, profile settings, public routes) | Excluded | Credential, integration and account surfaces; product reads may offer StudioFlow links without file credentials |

## Progress

- Discovery captured the baseline and release boundary. Domain contracts and the
  delegated Data API gate are in implementation. Verification evidence will be
  recorded against the final capability rows.
