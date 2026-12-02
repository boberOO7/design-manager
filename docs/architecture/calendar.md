# Calendar

## Boundary

Calendar presents stored events and live projections through one normalized UI
model. Only real studio events live in `calendar_events`; project deadlines,
task milestone deadlines, CRM Lead follow-ups, availability, and people/studio
events retain their own canonical sources.

## Calendar item sources

| Source | Canonical storage | Visibility/relevance |
| --- | --- | --- |
| Real event | `calendar_events` plus invites/participants | RLS plus semantic event roles |
| Project deadline | `projects.due_date` | Accessible assigned project or admin scope |
| Task deadline | `task_deadlines` | Accessible project; “mine” uses task assignee |
| Actual task/review time | `work_log_entries` | Owner or active studio admin, with task/project visibility |
| Planned task time | `task_plan_slots` | Owner or active studio admin, with task/project visibility. Only the owner can change a slot. |
| Private time-off request | `time_off_requests` | Requester and active administrators |
| Coworker availability | Privacy-safe RPC projection | Approved intervals and generic label only |
| Birthday/anniversary | Profile and studio membership dates | Active studio membership rules |
| Payroll reminder | Finance payroll/bonus expected obligations | Admin-only, amount-free reminder; includes own configured pay |
| Studio day off | `studio_days_off` | Active studio members |
| Candidate interview reminder | `crm_recruiting_cycles.interview_at` without a live linked event | Administrator-only; “mine” uses responsible administrator |
| CRM Lead follow-up | `crm_leads.next_contact_at` | Administrator-only; “mine” uses responsible administrator |

Salary reminders project created Finance obligations through `finance_payroll_calendar`;
joined-at dates never generate pay schedules. Changing expected payment timing
updates the reminder without changing its source identity or implying payment.

Views are Month, Week, Day, and Agenda. Task deadlines are hidden by default in
dense views. Timed values use the Calendar timezone preference, with Kyiv as the
fallback. Project/task deadlines and full-day time off preserve date-only
semantics. Timed work intervals and planned slots share the Week and Day grid.
An entry's unplaced minutes appear in the day-level lane. Actual and planned
duration are summed separately. Plans never feed Work Log or labor totals.
The authenticated user's calendar time-format preference is stored in Supabase
Auth user metadata and normalized to 24-hour time when absent or invalid. It is
presentation-only and does not alter stored timestamps or Kyiv timezone rules.

## URL state and refresh ownership

Each date anchor loads an authorized calendar snapshot covering the union of
the 42-day Month grid and the 30-day Agenda. The calendar then loads detailed
Work Log and plan blocks for the active view. A view tab outside the loaded work
range requests its blocks while the rest of the calendar stays usable. View
tabs push URL history locally, and date changes use server navigation.
Pending-request badges count only requests overlapping the active view's range.
Person, project, mine, and source filters use the same collection and replace
URL history locally. Direct URLs and Back/Forward restore the view and filters.
Event/request notification links remain server navigation, including the explicit
`refresh` token used to reopen refreshed details.

Route Handler mutation results merge into the local collection by item key.
Refreshing the snapshot or extending the loaded work range preserves mutations
completed after the request began. Open form drafts remain local. Calendar
itself has no item realtime subscription; notification delivery belongs to the
shell. The plan picker searches eligible tasks by task or project name and
loads results in pages after opening.

Task range reads first fetch lightweight candidates with an in-range milestone,
keeping their complete deadline collection. The canonical next-unreached
milestone selector then determines which tasks need full Calendar details.
The full rows are checked again before projection. Candidate pagination and
bounded detail batches avoid Data API row limits and oversized ID filters.
Tasks still load when hidden by a source filter, so local toggles need no fetch.

Private review notes load independently of linked day-off details and their
dependent compensation-event read.

## Company days off

`studio_days_off.date` is the inclusive start; `end_date` is the inclusive end.
Legacy rows with a null end cover only their start date. A period retains one
record and ID through creation, editing and deletion; separately selected dates
create individual records in one atomic insert. Existing adjacent days are not
automatically merged into periods.

Active members can read company days off; only active studio administrators can
write them. Column grants and RLS remain the boundary. A per-studio GiST exclusion
constraint rejects overlapping date ranges, including concurrent writes.

The annual manager includes periods overlapping the selected year. Calendar
views receive one multi-day all-day item. Worklog/reminder, team activity and
profile queries load overlapping periods and expand only their requested date
window. Both Finance labor basis functions exclude every covered date from
scheduled minutes. Successful mutations enqueue the existing automatic-labor
recalculation once per request.

## Semantic event types

Real events use language-neutral types: general, meeting, interview, site visit,
business trip, presentation, internal review, and work makeup. Types determine
the meaningful roles and fields: invitees, owner, assignee,
participants, destination, meeting mode, recurrence, or linked day off.

Invariants:

- New project events may use planned, active, paused, or completed projects.
- Completed projects remain available for follow-up calendar work such as site
  visits, while appearing after current projects in the event picker.
- Archived projects cannot receive events.
- Event creation with invitations is atomic. Specialized participant/assignee
  updates use guarded database operations.
- Site visits and business trips use `calendar_event_participants` for active
  project members, without RSVP. Administrators select multiple people; employees
  retain self-only assignment. Site-visit additions notify each new participant;
  relevance and Google projection use the participant set. Legacy visit assignees
  are backfilled into that relation; interviews keep their single assignee.
- General events, meetings and presentations may include their owner as an invitee.
  Meetings/presentations default the creator into the removable participant list;
  ownership retains management rights but does not otherwise imply participation
  or hours. Explicitly including the creator auto-accepts their invitation;
  other invitees start pending and must accept for hours to count. Later
  acceptance includes past event dates. The migration also accepts unanswered
  pending self-invitations on live events and preserves recorded declines.
  Site-visit/trip assignments and interview assignees retain their non-RSVP roles.
- Interviews can link to one same-studio recruiting cycle through
  `calendar_events.recruiting_cycle_id`; one live event represents its interview
  date. Calendar changes atomically update `interview_at`; CRM date changes move
  the linked event while preserving its duration. Removing the date or cancelling
  the event clears the other surface. Deleting a cycle cascades its linked events.
  Dates entered in CRM before a Calendar event is linked appear as start-only
  reminders, without a fabricated interviewer or duration, and are suppressed
  once the real event exists. CRM stage, outcome and responsible administrator
  remain independent of the Calendar interviewer.
- Recurrence preserves a root series and occurrence identity; update/cancel
  behavior must keep Google mappings and reconciliation rooted consistently.

## Finance business-trip projection

When Finance setup is finalized, a real `business_trip` event automatically ensures
one same-studio Finance trip. Event and participant triggers synchronize operational
metadata; finalizing Finance also links existing eligible events. Reads never create
additional trips. Business trips cannot recur. All-day Calendar ends are exclusive;
Finance stores the inclusive local end date, preserving Kyiv/DST semantics.

Calendar owns dates, destination/project context, note and participants. Finance owns
plans, actual costs, payments, FX and reconciliation. Once financial entries exist,
the Finance project attribution is fixed even if Calendar changes its project.
Removed participants retain their Finance history. Cancellation/type change/deletion
marks the source state; an empty Finance trip becomes cancelled, while a trip with
financial entries keeps its status and obligations for explicit admin review.
Physical deletion clears only the live event FK, preserving source identity.

The event detail offers administrators a contextual Finance link. Employee Calendar
creation can project operational metadata but never grants Finance access. Manual
Finance trips remain independent; no reverse Calendar creation or synchronization
is implied. See [Finance — Business trips](finance.md#business-trips).

## “Relevant to me”

`isCalendarEventRelevantToUser()` is the canonical predicate for real events:

| Event type | Relevant user |
| --- | --- |
| Site visit, interview | Assignee |
| Business trip | Participant |
| Meeting, presentation | Invitee |
| General, internal review | Invitee |
| Work makeup | Organizer |

The Calendar “mine” filter and Google projection share this rule. RLS visibility
is broader in some cases and must not be substituted for synchronization
relevance.

## Time off and privacy

- Request types and their approval thresholds are domain rules; inspect the
  current time-off migrations and `src/lib/administration.ts` before changing
  them.
- Request type, private note, pending state, and rejection state are limited to
  the requester and active administrators. Review notes are stored separately
  and are readable only by active administrators.
- Coworkers receive only approved interval, display name, and “Out of office”
  through `get_calendar_coworker_availability`.
- Administration and Calendar share the same Route Handler review workflow.
- Approval/rejection/cancellation notifications exclude private/review notes.
- Work-makeup events link to approved day-off requests and must preserve the
  compensation relationship.

## Google Calendar projection

- Projection is one-way: StudioFlow to a dedicated secondary
  `{studioName} Team` calendar for each connected user.
- StudioFlow remains authoritative. Google-to-StudioFlow sync is not implemented.
- Connect creates and persists an exact secondary-calendar ID. Disconnect deletes
  that calendar before revoking authorization and clearing local connection state.
- Manual full repair and event-scoped reconciliation use the same relevance
  predicate and deterministic source keys.
- Event, invitation, participant, assignee, cancellation, and recurrence writes
  enqueue one coalesced outbox row per root event in the same transaction.
- Post-response processing is an accelerator. The protected scheduled drain is
  the durable retry path with bounded attempts.
- Revoked/expired credentials mark the connection for reconnection and must not
  fail the originating StudioFlow Calendar write.
- Synthetic Calendar items, external calendars, attendees, reminders, holidays,
  and inbound synchronization are not projected.

## Canonical sources

- `src/types/calendar.ts`
- `src/lib/calendar.ts`
- `src/lib/calendar-event-types.ts`
- `src/lib/calendar-event-form.ts`
- `src/lib/calendar-recurrence.ts`
- `src/lib/calendar-system-events.ts`
- `src/lib/validation/calendar.ts`
- `src/data/queries/calendar.ts`
- `src/data/queries/calendar-item.ts`
- `src/app/api/calendar/`
- `src/lib/google-calendar/`
- `src/app/api/integrations/google-calendar/`
- Calendar, time-off, invitation, recurrence, semantic-type, day-off, task-deadline,
  and Google reconciliation migrations and tests
