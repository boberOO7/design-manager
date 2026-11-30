# StudioFlow MCP Full Product Coverage 3.0

## Executive overview

The local baseline provided 28 read tools and four approval actions. The 3.0
catalog defines 123 tools across 57 readers and 66 approval actions. It
preserves the existing names and adds operational writes, CRM and commercial
proposals, ledger and planning workflows, contractor and office tools, and
privacy-bounded submissions and feedback. The catalog below lists tool
families and their access requirements. Scope and role determine the visible
catalog per connection.

Local verification covers the historical baseline, 3.0 module contracts, focused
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

| Capability | Read | Write and confirmation | Access, limits and evidence |
| --- | --- | --- | --- |
| Task search, details, descriptions, participants and recorded related collections | Covered | Partial · create, edit, status and comments require confirmation | Standard grant and current task or project permissions. 2.0 accepted filters and related reads. New edits use the task details RPC and approved task version. |
| Checklist, schedule, dependencies and corrections | Covered for recorded data | Partial · edit an item, apply a template to an empty checklist, and create an active correction with confirmation | Canonical checklist, milestone and correction workflows preserve completion records. Point-in-time assignment and deadline reconstruction is unavailable. |
| Portfolio, archive, progress, team, directions, stages and activity | Covered | Partial · create from template, edit, lifecycle, archive, restore, assign or remove members and configure stages require confirmation | Standard grant and current project visibility. Removal shows every affected open task and its replacement assignment. Stage configuration preserves the set of stages. |
| Project work directions | Covered for recorded directions | Partial · create, edit, reorder and change status require confirmation | Current administrator. Direction creation uses the active preset and previews generated stage configuration. Completion names tasks affected by the recorded transition. |
| Calendar visibility, recurring events, invitations and milestones | Covered | Partial · general events, recurring general events, meetings, presentations, moves, cancellation and RSVP require confirmation | Occurrence edits and cancellations apply to general series organized by the caller with no invitees. Existing participant and timezone checks remain authoritative. |
| Professional directory, availability and workload | Covered | Not applicable for directory and reporting | Self, colleague and administrator fields follow existing Team visibility. Membership and HR administration are considered separately. |
| Time-off request, status and approval | Covered | Partial · request, cancel, approve and reject require confirmation | Company breaks and approved availability are visible through the current rules. Approval count remains database-owned. Request notes stay private. |
| Saved Work Log, daily submission and aggregates | Covered for saved records | Partial · submit or edit caller's manual task or internal work with confirmation | Canonical day saver preserves other rows and rechecks the version. Internal work requires administrator permission. Timer-backed dates retain the StudioFlow timer workflow. |
| Notifications, dashboard, Statistics and Leaderboard | Covered for work inbox and existing reports | Partial · confirm marking one visible work notification read | Recipient inbox, named periods and administrator report restrictions are unchanged. Dashboard and report writes are not applicable. |

### Studio operations and feedback

| Capability | Read | Write and confirmation | Access, limits and evidence |
| --- | --- | --- | --- |
| Contractor professional profiles, category, phone and website | Partial | Partial · create and edit require confirmation | Confidential scope and current directory permissions. Search omits contact data, which is available for one authorized profile. |
| Equipment inventory, workstations and service records | Partial | Partial · create, edit, assign, return, assign employees to workstations and start, complete or record service require confirmation | Confidential scope and administrator permission. Workstation allocation checks the prior assignment. The product has service history and current location. |
| Office assignments | Partial | Partial · create or transition require confirmation | Standard grant and current actor or administrator permissions. Lifecycle transitions use the office assignment RPC. |
| Project, checklist and direction templates | Partial | Partial · save or use requires confirmation | Administrator permission. Canonical template writes and project creation own copy behavior. Preview lists template contents. |
| Project and checklist template folders | Partial | Partial · create, rename and move templates require confirmation | Administrator permission. Moves run as one operation for the full selected set. Folder deletion remains a browser workflow. |
| Identified and anonymous internal submissions | Partial | Partial · create, nonanonymous discussion and administration require confirmation | Confidential scope. Anonymous records omit author, identifiers and precise times in MCP, and cannot be opened for discussion. Private administrative notes are preserved by the browser operation. |
| Client survey template, preparation and aggregate results | Partial | Partial · save or publish a template and prepare an invitation require confirmation | Confidential scope and administrator permission. No invitation token is returned. A single response does not reveal ratings. Result output is studio-wide and excludes response rows. |

### Commercial and financial operations

| Capability | Read | Write and confirmation | Access, limits and evidence |
| --- | --- | --- | --- |
| CRM lead and contact lookup, statuses, follow-up and history | Partial | Partial · create, edit, status and follow-up require confirmation | CRM scope and administrator permission. Internal notes stay outside tool results. Lead record changes match the approved fields and row version. |
| CRM lead conversion | Partial | Partial · create a linked project and mark the lead won with confirmation | CRM scope, write consent and administrator permission. The existing project creation transaction records the conversion in CRM history. |
| Lead commercial proposal | Partial | Partial · save an immutable PDF revision after confirmation | CRM scope and administrator permission. Calculator uses canonical commercial terms and returns priced rows. PDF links require the browser user's StudioFlow session. |
| Project order proposal | Partial | Partial · approve and save an immutable PDF revision | Finance read for calculation and history. Finance write for saving. The existing order calculation and PDF renderer are reused. The source fingerprint and presentation match the approved data before the order is recomputed under lock. |
| Accounts, ledger movements, expected items, due state and actuals | Partial | Partial · record receipts, expenses or expected items, settle in the payment or obligation currency, allocate existing payments and transfer after confirmation | Separate Finance read and write consent, administrator permission and active tenant settings. Currency conversion shows both the applied obligation amount and separate settlement and reporting FX. |
| Budget, saved Forecast, project agreement and settlement reports | Partial | Not applicable for reports | Finance read. Saved forecast months and totals omit raw line items. Project totals describe revenue, design agreements and payment progress. |
| Recognized actual P&L and project profitability | Partial | Not applicable for reports | Finance read. One month per request in reporting currency, with paginated projects, known recognized amounts and recorded review or FX gaps. |
| Payroll, compensation, opening balances and financial periods | Excluded | Excluded | Individual compensation and financial administration require a separate product decision. Posted entries are immutable and balances are ledger-derived. |

## Tool catalog

Baseline operational read tools use `studioflow:read`. Each administrator
report and sensitive domain also applies current StudioFlow authorization.
All writes need the general write grant, any listed domain scope, and their
own signed-in StudioFlow approval.

| Domain and access | Read tools | Approval actions |
| --- | --- | --- |
| Tasks · standard | `list_my_tasks`, `search_tasks`, `task_detail`, `task_collection` | `create_task`, `edit_task`, `update_task_status`, `add_task_comment`, `create_task_correction`, `update_task_checklist_item`, `assign_task_checklist_template` |
| Projects · standard | `list_projects`, `search_projects`, `project_detail`, `project_health`, `list_project_changes` | `create_project_from_template`, `edit_project`, `change_project_lifecycle`, `archive_project`, `restore_project`, `assign_project_member`, `remove_project_member`, `update_project_stage_configuration`, `create_project_work_direction`, `update_project_work_direction`, `reorder_project_work_direction`, `set_project_work_direction_status` |
| Calendar and time off · standard | `list_calendar`, `calendar_event_details`, `list_time_off` | `create_calendar_event`, `reschedule_calendar_event`, `cancel_calendar_event`, `edit_calendar_occurrence`, `cancel_calendar_occurrence`, `respond_calendar_invitation`, `request_time_off`, `cancel_time_off_request`, `approve_time_off_request`, `reject_time_off_request` |
| Team and Work Log · standard | `team_directory`, `team_member_detail`, `team_activity`, `list_work_log`, `list_work_log_entries`, `work_log_analysis` | `save_work_log_entry`, `save_internal_work_log_entry` |
| Statistics and productivity · standard | `personal_productivity`, `team_productivity`, `calendar_statistics`, `work_statistics`, `production_statistics`, `productivity_analysis`, `productivity_comparison` | Not applicable |
| Dashboard and work inbox · standard | `daily_briefing`, `list_notifications`, `list_work_notifications` | `mark_work_notification_read` |
| Contractor and equipment · confidential | `list_contractors`, `contractor_detail`, `list_equipment`, `list_workstations`, `equipment_history` | `create_contractor`, `update_contractor`, `create_equipment`, `update_equipment`, `assign_equipment`, `record_equipment_history`, `assign_workstation_employee`, `start_equipment_service`, `complete_equipment_service` |
| Office and templates · standard | `list_office_assignments`, `list_templates`, `list_template_folders` | `create_office_assignment`, `transition_office_assignment`, `save_project_template`, `save_checklist_template`, `save_direction_preset`, `create_template_folder`, `rename_template_folder`, `move_templates_to_folder` |
| Submissions and feedback · confidential | `list_submissions`, `submission_detail`, `feedback_template`, `feedback_summary` | `create_submission`, `add_submission_comment`, `manage_submission`, `save_feedback_template`, `create_project_feedback` |
| CRM and lead proposals · CRM | `search_crm_leads`, `crm_lead_detail`, `crm_lead_history`, `crm_lead_proposals`, `calculate_lead_proposal` | `create_crm_lead`, `update_crm_lead`, `update_crm_lead_status`, `update_crm_lead_follow_up`, `create_lead_proposal`, `convert_crm_lead_to_project` |
| Finance and project proposals · separate read/write scopes | `finance_balances`, `finance_movements`, `finance_expected_items`, `finance_actuals`, `finance_budgets`, `finance_saved_forecasts`, `finance_project_reports`, `finance_recognized_profitability`, `finance_payment_availability`, `project_proposals`, `calculate_project_proposal` | `record_finance_movement`, `save_finance_expected_item`, `record_finance_expected_payment`, `allocate_finance_payment`, `transfer_finance_funds`, `create_project_proposal` |
| Approval receipt · current write grant | `get_action_status` for an action ID from the same grant | Each row above prepares its own intent |

## Known limitations and exclusions

- **Historical reconstruction.** Product snapshots do not provide historical
  assignments and due dates for every earlier state. Project change windows
  cannot guarantee complete delivery when transactions commit late.
- **Project and template removal.** Removing a work direction physically deletes
  its unused stage configuration. Deleting a template folder moves all of its
  templates to Uncategorized. Those actions remain in the browser.
- **Calendar and Work Log.** Recurrence changes with invitees and review timer
  controls require operation contracts covering their side effects. Timer control
  can synchronize elapsed time and close or pause a session after eligibility
  changes. The manual Work Log actions use the existing day saver with explicit
  timer checks.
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
  Cross-currency allocation of already posted movements and ledger reversals
  need separate approval contracts.
- **Security and administration.** Auth credentials, role and policy changes,
  secrets, direct Storage, unrestricted SQL or API access, studio deletion
  and irreversible bulk actions are excluded. Member management and
  sensitive HR data remain in StudioFlow.
- **Payloads.** Previews show bounded approved content. Requests that exceed
  the supported preview size require a smaller approved operation. Large
  collections use bounded pages and documented continuations.

## Technical coverage and validation evidence

- Use [architecture](../architecture/studioflow-ai.md) for authorization,
  OAuth, transport and background boundaries.
- The authority for 3.0 is the
  [application catalog](../../src/lib/studioflow-ai/domain-catalog.ts),
  [approval page](../../src/app/(app)/settings/ai-integrations/actions/%5BintentId%5D/page.tsx),
  and [database gate](../../supabase/migrations/20261130115000_mcp_product_coverage_foundation.sql).
  Domain migrations bind each endpoint and preserve caller RLS.
- Focused Vitest passed 98 checks across 29 relevant files for the expanded
  123-tool catalog. Coverage includes scoped discovery, same-origin transport, OAuth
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
- The expansion passed 21 scope and audit assertions, 17 cross-currency settlement
  assertions and seven lead-conversion assertions. These cover exact transaction
  replay, separate payment and obligation currencies, immutable approved project
  details and recording one conversion history event. [Scopes](../../supabase/tests/ai_integration_product_coverage.test.sql) · [Cross-currency settlement](../../supabase/tests/finance_mcp_cross_currency.test.sql) · [CRM conversion](../../supabase/tests/ai_integration_crm_project_conversion.test.sql)
- The 123-tool production build passed TypeScript and generated all 34 static
  pages. The built proposal API returned 403 for a request without a session.
- The [native acceptance suite](../../tests/e2e/ai-integration.spec.ts) passed on
  the loopback production app with real administrator and employee OAuth grants.
  At 390 px it exercised keyboard consent and approval, scope separation, action
  receipt privacy, task search through status change, a cloned project with its
  team, template folder moves, a project direction, manual Work Log, and anonymous
  intake. It also verified CRM calculation, authenticated PDF delivery and lead
  conversion, equipment assignment and service history, contractor creation,
  recorded finance settlement and a repeat request, event creation, recurrence
  changes and RSVP, and vacation approval by two distinct administrators. The same
  run combined portfolio, CRM and Finance read results.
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
  Hosted migrations, deployment and activation remain pending separate
  authorization.
