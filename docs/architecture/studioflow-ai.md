# StudioFlow AI integrations

## Runtime boundary

The AI integration is an optional interface over StudioFlow's existing domain
services. A Node.js Next.js Route Handler at `/api/mcp` serves the official MCP
TypeScript SDK using Streamable HTTP. OAuth discovery is served from
`/.well-known/oauth-authorization-server` and
`/.well-known/oauth-protected-resource/api/mcp`; authorization codes,
registration, token exchange, refresh, and revocation are handled by the
StudioFlow application. Supabase OAuth is not the integration authorization
server. The route is absent unless `STUDIOFLOW_AI_ORIGIN` is a valid HTTPS
origin, or a loopback HTTP origin in local development.

Each MCP request validates an opaque StudioFlow access credential against the
server-side hashed token record, exact issuer and resource, expiry, revocation,
scope, current studio setting, and active user/studio membership. The server
then binds the fixed user to a verified Supabase client in request-local
`AsyncLocalStorage`. Domain queries run through that client under caller RLS;
the integration does not accept a client-supplied user or studio identity.
Actor context must remain isolated between concurrent requests.

StudioFlow brokers a native Supabase OAuth read session and verifies its ES256
claims. The delegated token has a non-user subject and the `studioflow_mcp`
role. The Data API hook validates the broker's short-lived proof against the
active grant, allowed path, method, and read-only transaction. It binds the
user identity for RLS within that transaction. The transport permits GET and
HEAD on the configured Data API origin and uses explicit read RPCs.
Integration records and session material stay in service-only tables.

## Scopes and consent

`studioflow:read` is the baseline scope. Studio administrators enable or
disable tenant access in Settings → AI integrations. Each employee connects
their own account and can revoke their own grant; administrators can manage
studio-wide access. Grants bind a specific client, user, studio, issuer, and
resource. Authorization uses PKCE S256, exact registered redirect URIs,
single-use codes, state round-tripping, and authorization-response issuer
identification. Refresh rotation and reuse revocation limit credential replay.
CIMD is restricted to the published Codex, Claude Code, and ChatGPT identities.
Only the two native clients may vary the port on their published loopback
callbacks. The authorization code and exchange remain bound to the exact URI
used for that login. DCR and configured clients use exact registered redirects.
The personal connection list assigns activity to individual grants when a tool
call succeeds. Earlier audit rows have no per-grant activity timestamp.

Coverage 3.0 has an independent release switch and four opt-in scope groups.
`studioflow:crm` covers sales and lead proposals, `studioflow:confidential`
covers supported contractor, equipment, submissions and feedback capabilities,
and `studioflow:finance:read` and `studioflow:finance:write` separate ledger
reads from requests to post. Finance writes require the general write scope
and finance read consent so a user can review the actual financial context.
The OAuth code records only requested and selectively approved groups. An
existing grant keeps its original scopes. The native Data API verifies each
allowlisted path against the live scope and current StudioFlow role before
applying RLS.

Action tools require `STUDIOFLOW_AI_ACTIONS_ENABLED=true`, a studio administrator
enabling actions, and a connection with explicit user consent for
`studioflow:write` alongside `studioflow:read`. The flag defaults to false.
The native Supabase session and Data API hook still enforce read-only access.
An action tool prepares a 15-minute intent and returns a StudioFlow approval
link. The signed-in owner claims its exact payload fingerprint.

After that claim, the server issues a one-use ticket with a 90-second window
and calls the existing domain mutation through the owner's verified browser
session. The ticket travels only to the operation's canonical Data API method
and path. Database guards match the ticket hash to the claimed intent and owner,
recheck the live native grant, studio setting, membership and role, and verify
the persisted changes. Deferred checks bind task milestones and checklist
items and the calendar invitation set to the approved payload. The database
commits `guarded_write_at` with the domain changes, so it can report completion
after a failed response and prevent replay. Status changes also compare the
approved prior status and `updated_at`.

For 3.0, the database binds each execution ticket to one cataloged mutation.
The browser worker rebuilds the preview from current data before executing.
Guards for financial postings, project and task workflows, and commercial
proposals enforce approved values or source versions inside the transaction
before calling the canonical operation. `get_action_status` can only return
the status and bounded receipt for the requesting grant, while the grant,
tenant, and actor can still use that operation.

The action catalog caps incoming intent requests at 300 per minute across
studios. The `20261129162300_ai_integration_prune_cadence.sql` migration
schedules `private.ai_integration_prune_expired()` every minute. Each run calls
the bounded OAuth cleanup routine and redacts up to 500 expired intent
payloads using `SKIP LOCKED`. It retains intent status, timestamps, request
hash, and idempotency key for outcome lookup and duplicate prevention.
Deleting an expired grant disables and detaches any digest still bound to it.

## Current MCP surface

The [MCP Coverage Matrix](../integrations/studioflow-mcp-read-coverage.md) maps
the read catalog to product capabilities, permissions, and verification. The
original read tool names and default inputs remain supported. MCP resources provide
`studioflow-analysis-guidance` and `studioflow-metric-interpretation`.
Prompts provide `daily-briefing`, `weekly-productivity-review`,
`project-health-assessment`, and `studioflow-diagnostics`; the
`team-workload-analysis` prompt is administrator-only. The three MCP Apps are
Daily briefing, Project health, and Productivity overview, each with a text
result fallback. Tool inputs and results have bounded schemas and payloads.
With action consent, administrators can request tasks with milestone
deadlines and checklists, plus general calendar events, meetings and
presentations. Members can request status changes for assigned tasks and
comments on accessible tasks. Every operation uses the usual StudioFlow
permissions and a separate approval.

## Data and background work

MCP reads reuse StudioFlow's task, project, calendar, work-log, productivity,
and notification domain queries. Tools return bounded structured data and
StudioFlow deep links. User-authored labels and comments are untrusted input;
private HR notes, Finance/CRM data, and unrelated free text are excluded.
Calendar, weekly Work Log and digest dates follow Europe/Kyiv rules.
Project change reads support a fixed inclusive start and exclusive end across
pages, with activity IDs available for deduplication. Each page marks its
coverage incomplete, including the last page. Keep scheduled reports paused
because a transaction can commit after its activity timestamp's reporting
window has closed, even after replay.

Daily digest preferences bind to a specific read grant. The hourly scheduled
database worker emits a generic, recipient-private notification starting at
09:00 Europe/Kyiv, deduplicated by local date. It rechecks the
active user, studio, grant, and read scope, and emits no task or project content.
The digest cron job starts paused. Delivery requires operator activation of
the job and a personal opt-in bound to a read grant. Users can cancel in
Settings → AI integrations. The worker only creates an in-app notification.

## Configuration and operational lifecycle

| Variable | Purpose |
| --- | --- |
| `STUDIOFLOW_AI_ORIGIN` | Canonical application origin; HTTPS except loopback development. MCP, OAuth and action approval require the configured host. An unset origin disables those routes. |
| `STUDIOFLOW_AI_SUPABASE_OAUTH_CLIENT_ID`, `STUDIOFLOW_AI_SUPABASE_OAUTH_CLIENT_SECRET` | Confidential native OAuth client used by the server broker. |
| `STUDIOFLOW_AI_DELEGATION_KEY` | Server-only AES-256-GCM session key used to protect delegated credentials and derive per-session read proof keys. |
| `STUDIOFLOW_AI_OAUTH_CLIENTS` | Optional JSON array of statically configured OAuth clients and exact redirects. |
| `STUDIOFLOW_AI_DCR_REDIRECT_URIS` | Space-delimited exact redirect allowlist for dynamic client registration. |
| `STUDIOFLOW_AI_ACTIONS_ENABLED` | Enables the action-consent surface. Defaults to false and requires a separate studio opt-in and connection consent. |
| `STUDIOFLOW_AI_COVERAGE_V3_ENABLED` | Advertises the 3.0 catalog and opt-in domain scopes on the existing pilot. Defaults to false. Individual writes still require action activation and approval. |

The [production runbook](../../integrations/studioflow-ai/production-runbook.md)
defines the migration, signing-key, read-only pilot and rollback sequence.
Disabling tenant access revokes existing grants and tokens. Disabling the
configured origin closes the deployed routes and leaves settings available
for revocation. Digest delivery can be paused independently at the cron job.

## Implementation map

- Transport and MCP tools: `src/app/api/mcp/route.ts`,
  `src/lib/studioflow-ai/transport.ts`, `read-tools.ts`, `intelligence.ts`,
  and `apps/`.
- OAuth and actor binding: `src/lib/studioflow-ai/oauth/`,
  `read-actor.ts`, `src/app/oauth/authorize/`,
  `src/app/api/integrations/ai/oauth/`, and `src/app/.well-known/`.
- User controls and approval: `src/app/(app)/settings/ai-integrations/`.
- Schema, guarded RPCs, and scheduled digest: AI integration migrations and
  `2026113011*` read coverage migrations.
- Install templates and portable workflows: `integrations/studioflow-ai/`.

The earlier release's local production-mode verification passed all five Playwright scenarios, including
the four OAuth scenarios, concurrent tenant isolation, all four approved
actions, status conflict, and meeting attendee checks. It also passed 116
focused pgTAP assertions, 107 focused Vitest checks, three MCP Apps sandbox
previews, and a production-mode discovery and authorization challenge smoke.
Hosted ChatGPT, Codex, and Claude connections, hosted signing-key behavior, and
provider rendering of MCP Apps remain in the activation checklist.
