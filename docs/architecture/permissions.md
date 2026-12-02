# Permissions

## Identity model

| Concept | Authority | Notes |
| --- | --- | --- |
| Auth user | Supabase Auth | Verify server-side with `auth.getUser()`. |
| Profile | `profiles` | Canonical person record; must be active for product access. A legacy `system_role` mirror remains. |
| Studio membership | `studio_members` | Tenant-scoped `admin`/`employee` authority, active state, and joined/removed dates. |
| Professional title | `profiles.job_title` | Descriptive; never grants access. |
| Project membership | `project_members` | Employee visibility and assignment to one project. |
| Task assignee | `tasks.assignee_id` | Owns task status/progress/checklist interaction. |
| Task collaborator | `task_collaborators` | Participates in visibility and personal work lists, but is not treated as the assignee for mutations. |

`src/data/queries/active-studio-membership.ts` is the canonical server resolver.
It accepts exactly one active membership and returns explicit unauthenticated,
no-studio, active-studio, and multiple-studio outcomes. The authenticated layout
also requires a matching active Profile.

The role is currently duplicated in `profiles.system_role` and
`studio_members.system_role`. Membership is the tenant-scoped source used by the
shell and most domains; team invitation/profile actions additionally require the
Profile mirror to agree and the profile-update RPC changes both atomically. Do
not add new authorization dependencies on the Profile mirror. Treat divergence
as invalid data until the duplicate field is deliberately retired or formalized.

## Access matrix

This table is a navigation aid. Verify the relevant RLS policy, grants, RPC, and
server guard before changing a write.

| Capability | Administrator | Employee |
| --- | --- | --- |
| Projects | All projects in active studio | Active project memberships only |
| Project create/edit/lifecycle/archive | Yes | No |
| Project membership | Manage | No |
| Task details/create/delete/bulk operations | Manage within studio/project constraints | No |
| Task status, production progress, checklist | Any eligible studio project task | Own assigned eligible task |
| Task leadership review | Configure and resolve eligible task rounds | Current reviewer may decide the active step; assignee may submit |
| Collaborative task visibility | Yes | Included where query/policy permits; collaboration does not grant assignee mutation rights |
| Dashboard | Studio metrics, attention, workload, own tasks | Personal tasks, projects, deadlines |
| Leaderboard / credited m² | Active studio admins only | No access; the legacy employee-visibility setting does not grant access |
| Team directory | Active and former members | Active directory |
| Employee profile task activity | Any studio member's profile | Own completed-task calendar and current work only; colleague profiles contain identity and permitted shared projects |
| Internal employee notes | Read and add within studio, including former employees | No access, including notes about self |
| Invite/edit/remove/restore studio members | Yes | No; self-service profile fields use separate constrained paths |
| Contractors | View both statuses, edit and delete, manage category metadata, recommendation, blacklist, and private terms, score and read own individual ratings | View/create/edit verified contacts, explicitly create classifications, read recommendations, blacklist status and rating aggregates |
| Contractor project links and reviews | View and edit links on accessible non-archived projects, read and write reviews for visible contacts | Same, within project and contractor access; project-linked reviews inherit project visibility |
| Time-off request | Own request | Own request |
| Time-off review/private details | All authorized studio requests | Own requests only |
| Calendar events | Subject to event/project rules | Subject to event/project rules |
| Submissions | Type/workflow-dependent management | Create and participate where authorized |
| Office assignments | Create/manage/cancel; read all in studio | Read and transition assignments for which responsible |
| Workstations and equipment | Read and manage within active studio | No access |
| Finance settings, accounts, cash ledger/FX, categories, expected items, settlement, project agreements/revenue, employee compensation, recurring obligations, cash budgets, forecasts/snapshots and unapplied money | Active profile and active studio admin; RLS, guarded RPCs and caller-context views, including archived projects | No access, including the Project Finance tab |
| Client feedback templates, invitations, responses and studio analytics | Active studio admins only; public bearer links expose only the questionnaire and accept one response before expiry/revocation | No access |
| Internal Work Log activities | Log own activities and read studio history | No access; guarded daily RPC and restrictive row-read policy |
| Notifications | Own recipient rows only | Own recipient rows only |

## Invariants

- RLS and explicit grants are the final boundary. UI visibility and server checks
  are defense and feedback, not authorization by themselves.
- All tenant-owned writes must resolve the actor's active studio and prevent
  cross-studio references.
- `system_role` is currently only `admin` or `employee`. Professional titles and
  other descriptive profile metadata must not be consulted for authority.
- Invitation is administrator-only. New users receive employee membership in
  the inviter's current studio and no automatic project membership.
- Project access for employees ends when project membership becomes inactive.
- Studio-member removal preserves history, removes operational access, and may
  require explicit reassignment of open work. Restoration does not recreate
  project memberships automatically.
- Project-member and studio-member removal use atomic RPCs so impact checks,
  reassignment, and deactivation cannot diverge.
- Notification reads constrain both notification ID and current recipient.
- Private time-off notes never enter coworker availability or notification
  content. Review notes are stored in an administrator-only RLS surface and
  never enter employee-accessible request rows, availability, or notifications.
- Credited m² and its history are admin-only at the canonical server query and
  attribution/stage-budget RLS boundaries, including active-profile checks.
  Task column grants exclude the private productivity snapshot; a verified
  admin server path reads it only for Dashboard accounting. Profile task activity uses completion dates
  and current assignment/collaboration under viewer project RLS, without area
  fields. It never enters colleague profile payloads. Heatmap time-off context
  contains approved dates only, without private request/review details.
- `employee_profile_notes` is append-only and admin-only at RLS and server
  boundaries. Review month is independent of creation time; multiple entries per
  employee/month are allowed. Restrictive membership/author foreign keys preserve
  history after deactivation. Notes and their counts never enter colleague profile
  payloads, activity, or notifications.
- Privileged `security definer` functions must use an empty `search_path`, verify
  the actor internally, and have `PUBLIC`/`anon` execution revoked. Private
  helpers are not browser APIs.
- The admin/service client is server-only and limited to genuinely privileged
  workflows such as user invitation, bootstrap, avatar cleanup, or Google job
  processing.

## Canonical sources

- `src/data/queries/active-studio-membership.ts`
- `src/data/queries/active-studio-admin.ts`
- `src/data/queries/current-user-profile.test.ts`
- `src/app/(app)/layout.tsx`
- `src/app/(app)/team/actions.ts`
- `src/data/mutations/task-status.ts`
- `src/app/(app)/contractors/actions.ts`
- `supabase/migrations/` — search the owning table/RPC for current policy state
- `supabase/tests/` and `*.contract.test.ts` — authorization contracts

See [database.md](database.md) for schema workflow and [calendar.md](calendar.md)
for the Calendar privacy boundary.
