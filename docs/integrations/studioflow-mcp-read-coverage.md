# StudioFlow MCP Read Coverage 2.0

The baseline, `756240e`, registered nine tools for all connected members and
`team_productivity` for administrators. The 2.0 catalog has 28 registered read
tools, including seven administrator-only reports. This matrix covers product
capabilities within an active studio. **Covered** requires evidence at the relevant boundary.
**Partial** records a data or verification gap. **Missing** means the catalog had
no corresponding read. **Excluded** records an intentional release boundary.

## Capability matrix

| Capability and product source | Baseline | 2.0 tool and scope | Status and evidence |
| --- | --- | --- | --- |
| My Tasks — assignee, collaborator, and active correction (`tasks.ts`, `get_personal_task_ids`) | Partial · personal list only | `list_my_tasks`, `search_tasks` with `mineOnly` | Partial · delegated acceptance pending |
| Project Board — title, project, assignment, workflow, priority, and active due dates (`tasks.ts`, `task-deadlines.ts`) | Missing | `search_tasks`; sort by creation, deadline, or completion. Current operational overdue excludes paused or blocked schedules | Partial · SQL authorization and deadline ordering passed; delegated acceptance pending |
| Task completion and deadlines by period (`task_deadline_completions`, `task_status_periods`) | Missing | `search_tasks` with completion or current-due dates; `task_collection` for recorded milestones and status periods | Partial · stored events support historical investigation; no reconstruction of a past due-date/assignment snapshot |
| Task drawer — description, project, collaborators, reviewers, scheduling and progress (`task-payload.ts`) | Missing | `task_detail`; description continues by Unicode code-point offset, relationships follow task visibility | Partial · search-to-description and response shape passed in the SDK fixture; real delegated acceptance pending |
| Task drawer — checklist, comments, corrections, review rounds, dependencies and work history (task routes) | Missing | `task_collection` pages one relationship at a time; Work Log access follows self/admin RLS | Partial · targeted tests and delegated acceptance tracked below |
| Projects and Archive — title/code, dates, lifecycle and portfolio membership (project and archive routes) | Partial · active list only | `search_projects`, `list_projects`; inclusive due/completion dates and sorts, archive access follows project and administrator permissions | Partial · delegated acceptance pending |
| Project workspace — details, members, directions, stages, progress and open work (`project-progress.ts`) | Partial · limited `project_health` task sample | `project_detail`, `search_tasks`; progress uses the StudioFlow calculation and visibility control | Partial · delegated parity pending |
| Project workspace — recorded operations and changes (`project_activity`) | Partial · event type/date only | `list_project_changes`; optional entity and operational-field filter, fixed time window, paginated manual review | Partial · no delivery guarantee for transactions that commit after the window is read; delegated acceptance pending |
| Team — professional directory and profile (Team routes) | Missing | `team_directory`, `team_member_detail`; former members are administrator-only | Partial · focused tests passed; delegated acceptance pending |
| Team — assignments and work context (Team profile, Dashboard, Team Activity) | Missing | `search_tasks`, `team_member_detail`, `team_activity`, `work_log_analysis`; per-person time follows its original role boundary | Partial · completeness of the work view tracked in acceptance |
| Calendar — visible events, date windows, recurring occurrences and overrides (`calendar.ts`) | Partial · bounded calendar summary | `list_calendar`; optional event, project, attendee and title filters | Partial · delegated recurrence and pagination acceptance pending |
| Calendar — event detail, attendees and invitation status (Calendar event drawer) | Missing | `calendar_event_details`; StudioFlow deep links, descriptions and attendee pages, no meeting or external file URL | Partial · delegated participant acceptance pending |
| Calendar — project milestones and task deadlines (`calendar-tasks.ts`) | Partial · capped candidates | `list_calendar`, `search_tasks`; recorded deadlines and active milestones | Partial · delegated calendar acceptance pending |
| Calendar — deadlines changed in the past (`task_deadline_completions`, `project_activity`) | Missing | `task_collection`, `list_project_changes` | Partial · committed milestone outcomes and recorded changes only |
| Time-off and company days off (Calendar and Administration) | Missing | `list_time_off`; self/admin request status, approved coworker availability, company closures | Partial · delegated employee/admin acceptance pending; private reasons and notes excluded |
| Saved Work Log — rows and aggregate time by period, person, project and task (`work-log.ts`) | Partial · personal weekly/time totals | `list_work_log_entries`, `work_log_analysis`, `list_work_log`; employees self, administrators studio | Partial · SQL scope and summed minutes passed; delegated RPC and row pagination pending. The aggregate uses a bounded date range and reports when its paging limit is reached |
| Weekly Work Log — calendar time and submission state (`work-log.ts`) | Missing | `list_work_log` with `includeCalendar`; canonical calendar time and saved entries | Partial · see SDK fixture evidence below; no live timer synchronization |
| Production and operational statistics (`/statistics`) | Partial · credited totals only | `production_statistics`, `team_activity`; named reporting periods, production counts, completed durations and team availability | Partial · canonical production fixture passed; delegated acceptance pending |
| Statistics — Calendar duration and review-session reports (`getStatisticsStreams`) | Missing | `calendar_statistics` and `work_statistics`; canonical named periods and paged project/person breakdowns for administrators | Partial · delegated parity and scope acceptance pending |
| Productivity and Leaderboard — area and completion credit, employee/project/task and comparable periods (`productivity-attributions.ts`, `/leaderboard`) | Partial · admin summary only | `productivity_analysis`, `productivity_comparison`; current active professional Leaderboard population for employee comparisons | Partial · canonical comparison fixtures and delegated acceptance tracked below |
| Notifications — recipient inbox, unread state and links (header notification bell) | Partial · selected task/calendar types, no detail | `list_work_notifications`; scoped task/calendar/time-off records with recipient-only access and current target visibility | Partial · delegated privacy and pagination acceptance pending |
| Dashboard — priorities, open assignments, due work, time and production (`dashboard.ts`) | Partial · `daily_briefing` | `daily_briefing` and the owning Tasks, Projects, Calendar, Time-off and Statistics tools | Partial · related capability evidence above |
| CRM — leads, contacts, proposals, recruiting, history and pipeline statistics (`/crm`) | Excluded | CRM remains in StudioFlow | Excluded · prospect and recruiting data outside this release, including linked interview calendar records |
| Finance — accounts, ledger, planning, project economics, payroll, trips and reports (`/finance`, Project Finance) | Excluded | Finance remains in StudioFlow | Excluded · financial and compensation data outside this release |
| Employee submissions, surveys, feedback analytics, employment, internal HR notes, detailed attendance and compensation (`/submissions`, `/feedback`, `/survey`, Team profile) | Excluded | Product privacy controls remain in StudioFlow | Excluded · private submissions, client feedback and confidential personal data |
| Office and Equipment — assignments, rooms, maintenance and history (`/office/*`) | Excluded | Office and Equipment remain in StudioFlow | Excluded · explicitly outside this release |
| Contractors — external contacts, categories and profiles (`/contractors`) | Excluded | Contractor directory remains in StudioFlow | Excluded · external contact data outside the agreed work modules |
| Administration and Templates — invitations, studio settings, reusable templates and direction presets (`/admin`, `/projects/templates`) | Excluded | Management surfaces remain in StudioFlow | Excluded · administration/configuration scope; instantiated project workflow and operational time-off are covered above |
| Account, AI connections, Google sync, credentials and files (`/settings/ai-integrations`, profile settings, Storage) | Excluded | StudioFlow navigation links | Excluded · no Storage credentials or arbitrary file URLs; task drawer has no independent attachment read surface |
| Work Log daily drafts, active timer estimates, lunch intervals and suggested rows (`getDailyWorkLog`) | Excluded | Saved and recorded read data only | Excluded · daily draft loading synchronizes timers, and personal timeline details exceed the agreed report fields |
| Mutation tools, digest and automatic project-change delivery | Excluded | Read-only grant and manual activity windows | Excluded · manual history windows cannot guarantee complete delivery |

The original tool names and default payload shapes remain supported. The legacy
notification totals now omit inaccessible task targets and excluded calendar
targets. The inbox verifies compact recipient records against current targets
before it counts them, so source work grows with the inbox or requested window.
A recorded calendar replacement suppresses its original occurrence in delegated
reads. The broker's read-only RPC checks the caller's visibility of the work
series in the requested studio and pages pairs of series IDs and original
occurrence starts. The materializer preserves visible moved occurrences and
suppresses originals whose replacement is absent from the work results. The
ordinary Calendar view may still show the original when RLS hides its replacement.

## Acceptance and release evidence

- **Database** — `pnpm exec supabase test db supabase/tests/task_read_authorization_sets.test.sql --local` passed 126 assertions after applying the local active-deadline view and Work Log aggregation. The test checks caller-visible project sets for the new view, the next milestone, admin summed Work Log time, employee self-only totals and foreign-studio rejection.
- **Focused Vitest** — 82 tests passed across 12 files for the initial catalog. The recurrence follow-up passed 92 tests across seven affected files. The [SDK fixture](../../src/lib/studioflow-ai/read-catalog.test.ts) uses the official MCP client and fixture Data API responses. It covers role-specific discovery, task search to description, Unicode slices, read-only weekly Calendar time, recurring IDs, suppression of an inaccessible replacement, and preservation of a visible moved occurrence.
- **Calendar projection** — ten assertions passed in isolated PostgreSQL (PGlite) using the new RPC and the repository's Calendar visibility predicates. They cover a visible parent with an RLS-hidden child, narrow output fields, same-studio scoping, inactive and anonymous callers, ordinary authenticated claims, read-only enforcement, and request size. The RPC type was generated from that local system catalog. The native Auth and PostgREST gate are covered by the pending delegated acceptance.
- **Gate migration** — 20 assertions passed after applying the full pending migration to an isolated PostgreSQL fixture. With fixture request claims and a SHA-256 HMAC implementation, the SQL gate bound the actor for the new read routes and denied missing, stale and mismatched proofs, writes, out-of-scope paths, and inactive or ambiguous memberships. The audit accepted all 28 registered tools for administrators, recorded denied outcomes for the seven administrator-only tools under an employee grant, and updated activity only on success. This evidence covers the SQL functions. Delegated acceptance exercises native Auth and PostgREST.
- **Production build and HTTP smoke** — `pnpm build` passed for the final code, including TypeScript and static generation. The built loopback app returned `200` on both OAuth discovery routes, `401` with the MCP read-scope challenge for a missing bearer, and `403` for a foreign Origin.
- **Independent review** — registration and audit lists match all 28 tools, and the delegated gate lists the direct application endpoints. Review corrections include exact deadline filtering, canonical historical Statistics coverage, paged calendar and detail responses, scope-safe notification counts, and recurrence suppression without returning replacement details.
- **Delegated acceptance** — [Playwright scenarios](../../tests/e2e/ai-integration.spec.ts) cover administrator and employee credentials, task search and paging, a complete description, checklist and comments, project membership and privacy, historic activity, Work Log scope and totals, statistics, Calendar overlap and recurrence, recruiting exclusion and time-off privacy. They also distinguish a project outside the employee's assignment from a project in another studio. Run the two affected scenarios with the [loopback native OAuth fixture](../../integrations/studioflow-ai/production-runbook.md#локальна-валідація-фінальних-змін) after applying the local gate migration.

```sh
pnpm exec supabase migration up --local
pnpm exec playwright test -c tests/ai-integration.config.ts -g 'admin connects|employee cannot change'
```

## Progress

- Discovery baseline is `be3d113`. Core readers and generated contracts are in `95aef86`. Operational reports, filters and the updated delegated gate are in `4c89e7a`. Final page bounds and Work Log drilldown are in `b81de60`.
- The deadline and Work Log migrations were applied to the local database. Its Docker Engine and the loopback fixture became unavailable before `20261130112000_mcp_read_coverage_gate.sql` or delegated acceptance could run. Local release verification remains open. Hosted rollout requires separate approval.
