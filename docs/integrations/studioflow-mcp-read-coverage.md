# StudioFlow MCP Read and Write Coverage

## Executive overview

The standard catalog includes read and write tools across the product. It
contains 57 read tools and 82 mutation capabilities. The full
delegated catalog has 142 tool names, including execute, cancel, and the
prepared entry point for recurring calendar creation. The product surface
includes operational writes, CRM and commercial
proposals, ledger and planning workflows, contractor and office tools, and
privacy-bounded submissions and feedback. The catalog below lists tool
families and their access requirements. The live MCP entry point requires an
active administrator in an enabled studio. Scope and domain permissions
determine the visible catalog and allowed operations per connection.

The mutation policy is an explicit operation allowlist in
[`execution-policy.ts`](../../src/lib/studioflow-ai/execution-policy.ts).
Ordinary task, calendar, contractor, equipment, office and CRM changes use a
delegated write grant. Consequential and cross-domain changes use the persisted
prepare → execute intent flow with an in-chat preview. The server records the
delegated grant as authority. A client confirmation, MCP App interaction,
elicitation response, annotation or tool argument does not prove that a person
confirmed the operation. Finance changes require the separate Finance read and
write scopes and remain prepared actions.

The historical validation evidence below covers the previous site-confirmed
flow, 3.0 module contracts, focused
database and privacy tests, and the full mobile acceptance scenario with native
Supabase OAuth. Hosted verification and activation require a separate release
decision. [Activation and rollback](../../integrations/studioflow-ai/production-runbook.md#coverage-30-поетапне-ввімкнення)

**Covered** requires evidence for the relevant product, access and execution
boundary. **Partial** identifies an implementation, data or evidence gap.
**Missing** identifies a supported product workflow without an MCP route.
**Excluded** identifies an intentional boundary. **Not applicable** means
the capability has no corresponding write or read operation.

## Product coverage

### Projects, tasks and core operations

| Capability | Read | Write execution policy | Access, limits and evidence |
| --- | --- | --- | --- |
| Task search, details, descriptions, participants and recorded related collections | Covered | Partial · task create, edit, status, comments and checklist-item edits use delegated execution. Deletion, correction and review workflows use prepare → execute. | Standard grant and current task or project permissions. Deletion requires an administrator and preserves tasks with recorded Work Log time. Edits use the task details RPC and approved task version. |
| Checklist, schedule and dependencies | Covered for recorded data | Partial · checklist-item edits use delegated execution. Template assignment uses prepare → execute. | Canonical checklist and milestone workflows preserve completion records. Project template instantiation creates dependencies. The product exposes no standalone dependency edit for an existing task. |
| Task corrections and internal review | Covered for recorded rounds and corrections | Partial · correction and review operations use prepare → execute. | Native acceptance verifies correction creation, submission and approval while preserving original task completion. Current assignee, reviewer and administrator permissions apply per operation. Active timer effects stay in the browser. |
| Portfolio, archive, progress, team, directions, stages and activity | Covered | Partial · project creation, details, actual date corrections, lifecycle, archive, restore, membership and stage changes use prepare → execute. | Standard grant and current project visibility. Removal shows every affected open task and its replacement assignment. Stage configuration preserves the set of stages. |
| Project work directions | Covered for recorded directions | Partial · create, edit, reorder and status changes use prepare → execute. | Current administrator. Direction creation previews generated stages and their accounting roles, including the Facade design and drawing defaults. Completion names tasks affected by the recorded transition. |
| Calendar visibility, recurring events, invitations and milestones | Covered | Partial · event creation, rescheduling, participant updates and invitation responses use delegated execution. Single-event detail edits, cancellation, recurring creation and occurrence changes use prepare → execute. | Detail edits support single general events, meetings and presentations. They preserve RSVP for retained invitees and save event details and invite changes together. Occurrence edits and cancellations apply to participant-free general series organized by the caller. |
| Professional directory, availability and workload | Covered | Not applicable for directory and reporting | Self, colleague and administrator fields follow existing Team visibility. Membership and HR administration are considered separately. |
| Time-off request, status and approval | Covered | Covered · requests use delegated execution. Cancellation and manager decisions use prepare → execute. | Native acceptance verifies two distinct vacation approvals, cancellation, and rejection with a visible review note. Editing follows the existing cancel-and-refile workflow. Vacation approval count remains database-owned. Request notes stay private. |
| Saved Work Log, daily submission and aggregates | Covered for saved records and their time intervals | Partial · saving the caller's manual task time uses delegated execution. Removing a manual task row and saving internal work use prepare → execute. | The day saver validates intervals, preserves other entries and rechecks the version. Internal work requires administrator permission. Minute-only internal updates preserve existing intervals. Timer-backed dates retain the StudioFlow timer workflow. |
| Notifications, dashboard, Statistics and Leaderboard | Covered for work inbox and existing reports | Partial · marking one visible work notification read uses delegated execution | Recipient inbox, named periods and administrator report restrictions are unchanged. Dashboard and report writes are not applicable. |
| Birthday experience | Birthdays remain available through existing Calendar and Team visibility | Browser only · the annual greeting claim has no delegated execution | The dashboard celebration and private claim state are outside the MCP surface. |

### Studio operations and feedback

| Capability | Read | Write execution policy | Access, limits and evidence |
| --- | --- | --- | --- |
| Contractor professional profiles and linked projects | Covered for directory and profile | Covered · create and admin-only edit use delegated execution. Link and unlink use prepare → execute. | Confidential scope and current directory permissions. New contractors require a valid company email. Detail returns structured contacts, visible projects, blacklist status, ratings and designer resource availability. Contractor writes accept optional availability categories. The existing links contract remains supported. Project links require access to the contractor and an open project in the same studio. |
| Contractor CSV | Browser export of current results | Browser import with confirmed preview | Existing profile permissions apply. Bulk transfer does not have an MCP tool. |
| Contractor private terms, reviews, individual ratings, and blacklist administration | Browser | Browser | Existing MCP contractor tools exclude terms, discounts, commissions, review content, individual ratings and blacklist reason. Category creation uses the browser. |
| Equipment inventory, workstations and service records | Partial · inventory includes the open service ID, type and start date | Partial · inventory, workstation, assignment and service operations use delegated execution | Confidential scope and administrator permission. Workstation metadata edits preserve the approved staff assignment. Completed service history is available separately. |
| Office assignments | Partial | Create and transition use delegated execution. Administrator edits use prepare → execute. | Standard grant and current actor or administrator permissions. Administrators can change the responsible teammate, deadline, priority and status through the canonical assignment workflow. |
| Project, checklist and direction templates | Partial | Partial · save and template creation use prepare → execute | Administrator permission. Canonical template writes and project creation own copy behavior. Preview lists template contents. |
| Project and checklist template folders | Partial | Create, rename, delete and batch moves use prepare → execute | Administrator permission. Folder deletion previews the affected template count and moves the templates to Uncategorized. |
| Identified and anonymous internal submissions | Partial | Partial · submission and comment operations use delegated execution. Administrative handling uses prepare → execute. | Confidential scope. Anonymous records omit author, identifiers and precise times in MCP, and cannot be opened for discussion. Private administrative notes are preserved by the browser operation. |
| Client survey template, preparation and aggregate results | Covered for published template, current draft and studio-wide aggregate | Covered · survey creation uses delegated execution. Template administration uses prepare → execute. | Confidential scope and administrator permission. Invitation receipts omit access tokens. A single response does not reveal ratings. Result output is studio-wide and excludes response rows. |

### Commercial and financial operations

| Capability | Read | Write execution policy | Access, limits and evidence |
| --- | --- | --- | --- |
| CRM lead and contact lookup, statuses, follow-up and history | Partial | Partial · lead create, edit, status and follow-up use delegated execution. Deletion uses prepare → execute. | CRM scope and administrator permission. Internal notes stay outside tool results. Lead record changes recheck the row version. Leads with saved proposals cannot be deleted. |
| CRM lead conversion | Covered for the project link and conversion history | Covered · linked project creation and lead conversion use prepare → execute | CRM scope, write consent and administrator permission. Native acceptance and SQL tests verify the project and single history entry from the existing project creation transaction. |
| Lead commercial proposal | Covered for saved proposals, calculation and authorized PDF | Covered · saving an immutable PDF revision uses prepare → execute | CRM scope and administrator permission. Native acceptance verifies calculation, saved proposal and PDF delivery with a StudioFlow session. |
| Project order proposal | Partial | Partial · approve and save an immutable PDF revision | Finance read for calculation and history. Finance write for saving. The existing order calculation and PDF renderer are reused. The source fingerprint and presentation match the approved data before the order is recomputed under lock. |
| Accounts, ledger movements, expected items, due state and actuals | Partial | Partial · record, settle, allocate, transfer, reverse eligible movements and cancel eligible expected items use prepare → execute | Separate Finance read and write consent, administrator permission and active tenant settings. Project cancellation shows its impact on the outstanding amount and retains settled funds through the canonical Finance workflow. Reversal preserves the original entry and shows each allocation release. |
| Budget, saved Forecast, project agreement and settlement reports | Partial | Not applicable for reports | Finance read. Saved forecast months and totals omit raw line items. Project totals describe revenue, design agreements and payment progress. |
| Recognized actual P&L and project profitability | Partial | Not applicable for reports | Finance read. One month per request in reporting currency, with paginated projects, known recognized amounts and recorded review or FX gaps. |
| Payroll, compensation, opening balances and financial periods | Excluded | Excluded | Individual compensation and financial administration require a separate product decision. Posted entries are immutable and balances are ledger-derived. |

## Tool catalog

Baseline operational read tools use `studioflow:read`. Each administrator
report and sensitive domain also applies current StudioFlow authorization.
All writes need the general write grant and any listed domain scope. The
operation's execution class is explicitly listed in the
[policy map](../../src/lib/studioflow-ai/execution-policy.ts). Direct actions
run under delegated authority after the AI client invokes the tool. Prepared
actions return a persisted intent for an in-chat review and execute call. MCP
does not attest that a human accepted the preview.

| Domain and access | Read tools | Mutation tools |
| --- | --- | --- |
| Tasks · standard | `list_my_tasks`, `search_tasks`, `task_detail`, `task_collection` | `create_task`, `edit_task`, `update_task_status`, `add_task_comment`, `create_task_correction`, `manage_task_correction`, `resolve_task_review`, `update_task_checklist_item`, `assign_task_checklist_template`, `delete_project_task` |
| Projects · standard | `list_projects`, `search_projects`, `project_detail`, `project_health`, `list_project_changes` | `create_project_from_template`, `edit_project`, `update_project_actual_dates`, `change_project_lifecycle`, `archive_project`, `restore_project`, `assign_project_member`, `remove_project_member`, `update_project_stage_configuration`, `create_project_work_direction`, `update_project_work_direction`, `reorder_project_work_direction`, `set_project_work_direction_status` |
| Calendar and time off · standard | `list_calendar`, `calendar_event_details`, `list_time_off` | `create_calendar_event`, `prepare_calendar_series`, `create_operational_calendar_event`, `replace_calendar_event_participants`, `reschedule_calendar_event`, `edit_calendar_event`, `cancel_calendar_event`, `edit_calendar_occurrence`, `cancel_calendar_occurrence`, `respond_calendar_invitation`, `request_time_off`, `cancel_time_off_request`, `approve_time_off_request`, `reject_time_off_request` |
| Team and Work Log · standard | `team_directory`, `team_member_detail`, `team_activity`, `list_work_log`, `list_work_log_entries`, `work_log_analysis` | `save_work_log_entry`, `remove_work_log_entry`, `save_internal_work_log_entry` |
| Statistics and productivity · standard | `personal_productivity`, `team_productivity`, `calendar_statistics`, `work_statistics`, `production_statistics`, `productivity_analysis`, `productivity_comparison` | Not applicable |
| Dashboard and work inbox · standard | `daily_briefing`, `list_notifications`, `list_work_notifications` | `mark_work_notification_read` |
| Contractor and equipment · confidential | `list_contractors`, `contractor_detail`, `list_equipment`, `list_workstations`, `equipment_history` | `create_contractor`, `update_contractor`, `set_contractor_project_link`, `create_equipment`, `update_equipment`, `assign_equipment`, `record_equipment_history`, `create_workstations`, `update_workstation_metadata`, `assign_workstation_employee`, `start_equipment_service`, `complete_equipment_service` |
| Office and templates · standard | `list_office_assignments`, `list_templates`, `list_template_folders` | `create_office_assignment`, `transition_office_assignment`, `manage_office_assignment`, `save_project_template`, `save_checklist_template`, `save_direction_preset`, `create_template_folder`, `rename_template_folder`, `move_templates_to_folder`, `delete_template_folder` |
| Submissions and feedback · confidential | `list_submissions`, `submission_detail`, `feedback_template`, `feedback_summary` | `create_submission`, `add_submission_comment`, `manage_submission`, `save_feedback_template`, `create_project_feedback` |
| CRM and lead proposals · CRM | `search_crm_leads`, `crm_lead_detail`, `crm_lead_history`, `crm_lead_proposals`, `calculate_lead_proposal` | `create_crm_lead`, `update_crm_lead`, `update_crm_lead_status`, `update_crm_lead_follow_up`, `delete_crm_lead`, `create_lead_proposal`, `convert_crm_lead_to_project` |
| Finance and project proposals · separate read/write scopes | `finance_balances`, `finance_movements`, `finance_expected_items`, `finance_actuals`, `finance_budgets`, `finance_saved_forecasts`, `finance_project_reports`, `finance_recognized_profitability`, `finance_payment_availability`, `project_proposals`, `calculate_project_proposal` | `record_finance_movement`, `save_finance_expected_item`, `cancel_finance_project_expectation`, `record_finance_expected_payment`, `allocate_finance_payment`, `transfer_finance_funds`, `reverse_finance_movement`, `create_project_proposal` |
| Action lifecycle · current write grant | `get_action_status` returns a recorded outcome for an intent from the same grant. | Prepared actions use `execute_action` or `cancel_action` with the saved intent ID and fingerprint. The MCP App presents the preview and recorded result in the client. These calls express delegated authority and do not attest to human confirmation. |

Administrator productivity reads reflect exclusions and redistributed area while
preserving completion counts. The task-area inclusion setting is managed in
StudioFlow and is outside the `edit_task` write contract.

## Known limitations and exclusions

- **Task area inclusion.** Administrators set the flag in StudioFlow. MCP
  statistics reflect the resulting recorded area. MCP template saves preserve
  the flag on tasks referenced by their existing IDs.

- **Project receipt distribution.** Project-wide balances and confirmed batches
  of existing receipts across currencies are available in StudioFlow. The MCP
  `allocate_finance_payment` tool continues to match one existing movement to
  one expectation in the same currency through its approval flow.
- **Historical reconstruction.** Product snapshots do not provide historical
  assignments and due dates for every earlier state. Project change windows
  cannot guarantee complete delivery when transactions commit late.
- **Project direction removal.** Removing a work direction physically deletes
  its unused stage configuration and remains a browser operation.
- **Calendar and Work Log.** Recurrence changes with invitees and review timer
  controls require operation contracts covering their side effects. Timer control
  can synchronize elapsed time and close or pause a session after eligibility
  changes. The manual Work Log actions use the existing day saver with explicit
  timer checks. Timed entries must also respect the day's lunch. Lunch settings
  and manual breaks are managed in StudioFlow.
- **Task review.** Review decisions from a round with an active timer remain in
  StudioFlow because the canonical checkpoint records elapsed Work Log time at
  execution. Cancelling an underlying task completion remains a separate browser
  operation from managing a correction cycle.
- **Equipment.** Current assignment and repair history are distinct sources.
  StudioFlow does not persist a workstation reassignment ledger.
- **CRM and proposals.** Manual lead save follows the existing UI's behavior.
  Meta and website intake have separate duplicate handling. Candidate
  identities, recruiting notes and documents stay private. Saved proposals
  can be revised and downloaded in StudioFlow. No proposal or survey is sent
  to an external recipient automatically.
- **Finance.** The current live forecast updates schedule data. MCP reads
  saved forecasts without that effect. Recognized actuals report aggregate
  posted labor allocation. Estimated or unresolved labor, final profitability
  margin and individual payroll and labor sources remain outside the report.
  Cross-currency settlement is available when recording a new expected payment.
  The existing standalone allocation operation requires a posted payment and
  obligation in the same currency. Standalone release of allocations and refunds
  remain in Finance for individual review of the changed outstanding balance
  and any linked transaction. Reversals are limited to movements whose ledger,
  allocations and attribution can be previewed together. Payroll, trip-owned and recognized
  postings and movements with refunds or correction links have additional effects
  and remain in their existing Finance workflows.
- **Security and administration.** Auth credentials, role and policy changes,
  secrets, direct Storage, unrestricted SQL or API access, studio deletion
  and irreversible bulk actions are excluded. Member management and
  sensitive HR data remain in StudioFlow.
- **Payloads.** Previews show bounded approved content. Requests that exceed
  the supported preview size require a smaller approved operation. Large
  collections use bounded pages and documented continuations. Template pages load
  related tasks and checklist items for the selected page.

## Technical coverage and validation evidence

- Use [architecture](../architecture/studioflow-ai.md) for authorization,
  OAuth, transport and background boundaries.
- The authority for 3.0 is the
  [application catalog](../../src/lib/studioflow-ai/domain-catalog.ts),
  [execution policy](../../src/lib/studioflow-ai/execution-policy.ts),
  and [delegated execution gate](../../supabase/migrations/20261201010000_mcp_delegated_execution.sql).
  Domain migrations bind each endpoint and preserve caller RLS.

### Delegated release evidence

- The two loopback acceptance scenarios passed with locally issued OAuth
  credentials. They exercised task creation and editing, calendar and
  contractor operations, proposal calculation and PDF retrieval, finance
  posting, settlement and reversal, cancellation, concurrent idempotent
  retry, stale preview rejection, tampering, revocation, and insufficient
  scopes. The MCP App review, receipt, and text bridge fallback passed in
  the Chromium host simulator. [Acceptance scenarios](../../tests/e2e/ai-integration.spec.ts) · [App simulator](../../tests/e2e/studioflow-ai-mcp-apps.spec.ts)
- TypeScript, 62 focused Vitest assertions, and 115 pgTAP assertions passed.
  The independent security review verified grant renewal, same-session ticket
  binding, the exact mutation endpoint, and current Finance and tenant guards.
  [Delegated execution checks](../../supabase/tests/ai_integration_delegated_execution.test.sql)
- Codex App Server performed a local write after OAuth opt-in. Claude Code
  completed local OAuth connection and revocation. ChatGPT's pinned OAuth
  callback passed a loopback test. Hosted client rendering, in-client PDF
  display, and StudioFlow in Voice remain unverified.
  [Client setup and validation scope](../../integrations/studioflow-ai/setup.md)

### Previous release evidence

- Focused Vitest passed 113 checks across 34 relevant files for the expanded
  130-tool catalog. Coverage includes scoped discovery, same-origin transport, OAuth
  prerequisites, recurrence input, Unicode approval previews and privacy
  projections. The existing CRM proposal and task checklist contracts passed
  five additional tests.
- A disposable loopback PostgreSQL database accepted the migrations and was
  used to regenerate the public contracts. The usual local database was
  unavailable after a Docker Desktop mount failure. Focused PostgreSQL tests
  passed for the baseline action boundary, 3.0 scopes and 22 finance assertions,
  including a changed amount, stale approval and duplicate-payment prevention.
  Five more assertions passed for recognized profitability across pages, month
  bounds and payroll projection. [Profitability suite](../../supabase/tests/finance_mcp_profitability.test.sql)
- The expansion passed 22 scope and audit assertions, 17 cross-currency settlement
  assertions and seven lead-conversion assertions. These cover exact transaction
  replay, separate payment and obligation currencies, immutable approved project
  details and recording one conversion history event. [Scopes](../../supabase/tests/ai_integration_product_coverage.test.sql) · [Cross-currency settlement](../../supabase/tests/finance_mcp_cross_currency.test.sql) · [CRM conversion](../../supabase/tests/ai_integration_crm_project_conversion.test.sql)
- The Finance reversal suite passed 14 assertions for opposite ledger entries,
  allocation release, preserved original records, tamper rejection and exact
  replay. [Finance reversal](../../supabase/tests/finance_mcp_reversal.test.sql)
- The 130-tool production build passed TypeScript and generated all 34 static
  pages. The built proposal API returned 403 for a request without a session.
- The [native acceptance suite](../../tests/e2e/ai-integration.spec.ts) passed on
  the loopback production app with real administrator and employee OAuth grants.
  At 390 px it exercised keyboard consent and approval, scope separation, action
  receipt privacy, task search through status change, a cloned project with its
  team, template folder moves, a project direction, manual Work Log, and anonymous
  intake. It also verified CRM calculation, authenticated PDF delivery and lead
  conversion, equipment assignment and service history, contractor creation
  and editing with stale-profile and renamed-category rejection, survey draft
  round trips, publication and an invitation receipt without its access token,
  recorded finance settlement and a repeat request, reversal and
  restored balances, Finance reports, equipment workstation creation and editing,
  event creation, an employee site visit, recurrence changes and RSVP. It verified
  submission and approval of a correction without reopening the completed task,
  day-off cancellation and rejection, and vacation approval by two distinct
  administrators. The same run combined portfolio, CRM and Finance reads. Teardown
  verified zero test studios, accounts and pilot rows in the disposable fixture.
- Independent review found incomplete previews and insufficient transaction
  binding for direct Finance writes. Two focused correction reviews confirmed
  the expanded previews, generated types and Finance guards. The final review
  found no material access, payload, tenant or ledger issue in its scope.
- Independent review of the expanded catalog found mismatched endpoints,
  offset-sensitive timestamps, incomplete project stage previews, and a misleading
  profitability completeness label. A focused correction review confirmed the
  fixes and the project member removal approval boundaries. The internal Work Log
  action received a separate review of the saved day and timer boundary.
- Expansion reviews verified project-direction stage and task snapshots, exact
  template batches, binding a CRM conversion to the project inserted in its
  transaction, and identity or cross-currency Finance replay.
- The last review covered operational Calendar role and participant checks,
  cash-reversal effects, workstation metadata assignments, and task correction
  and review bindings. The contractor and survey follow-up confirmed the
  confidential draft boundary and the snapshot checks for profile edits and
  classifications. The SQL audit registry matches all 98 added tool names.

### Read Coverage 2.0 baseline

- **Database** — 173 pgTAP assertions passed on the migrated local database. The task authorization suite checks caller-visible project sets, the next milestone, administrator Work Log totals, employee self-only totals and foreign-studio rejection. The integration suite checks the existing OAuth and grant audit contract. [Task authorization suite](../../supabase/tests/task_read_authorization_sets.test.sql) · [Integration suite](../../supabase/tests/ai_integration_oauth.test.sql)
- **Focused Vitest** — 82 tests passed across 12 files for the initial catalog. The recurrence follow-up passed 92 tests across seven affected files. The final change passed 11 SDK and calendar-domain tests and eight Statistics tests, including a credited-area comparison across Kyiv month boundaries. The [SDK fixture](../../src/lib/studioflow-ai/read-catalog.test.ts) uses the official MCP client and fixture Data API responses. It covers role-specific discovery, task search to description, Unicode slices, read-only weekly Calendar time, recurring IDs, suppression of an inaccessible replacement, and preservation of a visible moved occurrence.
- **Calendar projection** — ten assertions passed in isolated PostgreSQL (PGlite) using the new RPC and the repository's Calendar visibility predicates. They cover a visible parent with an RLS-hidden child, narrow output fields, same-studio scoping, inactive and anonymous callers, ordinary authenticated claims, read-only enforcement, and request size. After applying the migration locally, all three added or extended schema contracts matched the Supabase CLI output.
- **Gate migration** — 20 assertions passed after applying the full pending migration to an isolated PostgreSQL fixture. With fixture request claims and a SHA-256 HMAC implementation, the SQL gate bound the actor for the new read routes and denied missing, stale and mismatched proofs, writes, out-of-scope paths, and inactive or ambiguous memberships. The audit accepted all 28 registered tools for administrators, recorded denied outcomes for the seven administrator-only tools under an employee grant, and updated activity only on success. The subsequent delegated acceptance exercised native Auth and PostgREST.
- **Production build and HTTP smoke** — `pnpm build` passed for the final code, including TypeScript and static generation. The built loopback app returned `200` on both OAuth discovery routes, `401` with the MCP read-scope challenge for a missing bearer, and `403` for a foreign Origin.
- **Independent review** — registration and audit lists match all 28 tools, and the delegated gate lists the direct application endpoints. Review corrections include exact deadline filtering, canonical historical Statistics coverage, paged calendar and detail responses, scope-safe notification counts, and recurrence suppression without returning replacement details.
- **Delegated acceptance** — both [Playwright scenarios](../../tests/e2e/ai-integration.spec.ts) passed with local Supabase Auth, PostgREST and real administrator and employee delegated tokens. Assertions cover task search and overdue cutoff, description, assignments, correction and status history, project progress, saved Work Log, calendar overlap and recurrence, approved absences, company break windows, inbox privacy, tenant separation, role changes and revocation. The run also verified ordinary Realtime delivery, delegated denial and removal of test accounts and pilot records. Reproduce with the [loopback native OAuth fixture](../../integrations/studioflow-ai/production-runbook.md#локальна-валідація-фінальних-змін).

```sh
pnpm exec supabase migration up --local
pnpm exec playwright test -c tests/ai-integration.config.ts -g 'admin connects|employee cannot change'
```

## Progress

- Preserved the verified four-action baseline in `2df3906`.
- Added selective sensitive consent and a separate 3.0 release switch in
  `c7f9581`.
- Added domain coverage and approval evidence in `81e3f40`.
- Applied and regenerated the database contracts through the local project and
  equipment migrations. Catalog expansion and acceptance evidence remain local.
- Added internal Work Log, recorded profitability, project direction operations,
  template folders, CRM conversion and cross-currency expected settlement to the
  local 3.0 catalog.
- `36200e8` records the 123-tool catalog and full native mobile acceptance.
- The final local catalog adds seven approval actions for operational Calendar,
  Finance reversals, workstation management and task review. The 130-tool native
  mobile run passed with all fixtures removed. Hosted migrations, deployment and
  activation remain pending separate authorization.
