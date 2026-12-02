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

StudioFlow brokers a native Supabase OAuth session and verifies its ES256
claims. Its JWT uses a synthetic subject and the `studioflow_mcp` role.
The Data API hook accepts GET and HEAD only on allowed paths in a read-only
transaction with the broker's short-lived HMAC. A mutation must present a
server-only one-shot ticket for the same signed native session, client and
actor, and the exact registered method and path. The hook verifies the proof
before substituting the actor subject and borrowing the authenticated role
for that transaction. Neither the native JWT nor either proof is shared with
the MCP client. The external MCP token is opaque, and the synthetic native
subject and role continue to restrict Auth, Storage and Realtime. Integration
records and session material stay in service-only tables. The private native
client registry pins the confidential Supabase broker ID independently of
studio membership. The broker remains bound to each signed native session.

## Scopes and consent

`studioflow:read` is the baseline scope. Active administrators of an enabled
studio can authorize their own clients in Settings → AI integrations. The Auth
hook, code issuance, and native grant lookup use live studio membership and
profile state. Losing that eligibility closes MCP access. Studio-wide
availability is managed through the guarded settings RPCs. Multiple
grants issued to the same OAuth client share one expandable row, with
permissions, activity and revocation available per grant. Grants bind a specific
client, user, studio, issuer, and resource. Authorization uses PKCE S256, exact registered redirect URIs,
single-use codes, state round-tripping, and authorization-response issuer
identification. Refresh rotation and reuse revocation limit credential replay.
Claude Desktop and claude.ai use the same hosted remote connector and HTTPS callback.
For that client, consent verifies the pinned public client ID,
authentication method and exact callback against Claude's published JSON document.
Only Claude Code and Codex may vary the port on their published loopback
callbacks. The authorization code and exchange remain bound to the exact URI
used for that login. DCR and configured clients use exact registered redirects.
The personal connection list assigns activity to individual grants when a tool
call succeeds. Earlier audit rows have no per-grant activity timestamp.

The standard catalog supports opt-in CRM, confidential, finance read, and finance write
scopes. Finance posting requires the general write scope, finance read, an
independent finance write opt-in, and a current studio administrator role.
The authorization code records only requested and explicitly accepted scopes.
The initial MCP challenge advertises read and, when actions are enabled, general
write access. Sensitive domain scopes require a separate explicit request.
The write checkbox also records the current execution consent on the code.
Only exchange of that code can carry the marker to its grant. Refresh
preserves the grant and its original scopes. Previously issued write grants
keep their existing read scopes and action-status access. They must reconnect
and explicitly opt in before using mutation tools.

## Execution and receipts

The studio write setting, `STUDIOFLOW_AI_ACTIONS_ENABLED=true`, and new
delegated write consent are required together. Each operation has an explicit
execution policy in `execution-policy.ts`. Ordinary operations validate and
execute in one MCP call. Consequential operations return a 15-minute
immutable intent with the saved fields, consequences, and a fingerprint
that binds the complete payload. Use `execute_action` or `cancel_action`
with just that ID and fingerprint. Recurring calendar creation uses
`prepare_calendar_series` and the same canonical calendar operation.

Native host prompts, MCP Apps buttons, and text agreement are interaction
patterns. StudioFlow supplies the structured preview and a text fallback.
The server attributes decisions to the delegated connection because OAuth consent
authorizes that client to act. A capability declaration, annotation,
elicitation response or click is never an independently verified user
signature. The shared MCP App renders the same prepared fields and the
result. Clients without the extension use the text and structured tool result.
The browser approval route is read-only. Cutover declines unfinished old
intents with no committed guarded write and preserves existing receipts.

Direct tools use the same intent and ticket runtime as prepared tools. A
grant-scoped idempotency key binds the operation and normalized request.
Decision uses compare-and-set and issues an internal ticket with at most a
90-second execution window. The ticket also binds the current access
credential. The write transaction rechecks revocation, tenant settings and
membership, operation scopes and role, live native session, endpoint, intent
expiry, and use of the ticket. Deferred guards match task and calendar child
rows to the stored action. Domain preparation rechecks the current state and
compares the saved preview. The canonical finance writer runs only after the
prepared balance is verified under its ledger lock, alongside existing FX,
settlement, allocation and reversal checks. The one-shot marker commits with
the domain mutation and prevents duplicate writes even after a lost response.

Audit records tie execution or cancellation to the grant, client, intent,
operation and request hash. `get_action_status` provides bounded receipts to
the originating grant while the caller may still access the operation.
Proposal receipts include a `studioflow://` PDF resource. Its reader verifies
the corresponding live CRM or finance read scope, admin role, and tenant RLS.
Clients can also use the existing signed-in StudioFlow record link.

The action catalog caps incoming intent requests at 300 per minute across
studios. The `20261129162300_ai_integration_prune_cadence.sql` migration
schedules `private.ai_integration_prune_expired()` every minute. Each run calls
the bounded OAuth cleanup routine and redacts up to 500 expired intent
payloads using `SKIP LOCKED`. It retains intent status, timestamps, request
hash, and idempotency key for outcome lookup and duplicate prevention.
Deleting an expired grant disables and detaches any digest still bound to it.

## Protocol and host interoperability

Coverage 3.0 is the StudioFlow catalog release. The transport accepts current
MCP 2026-07-28 stateless requests and legacy Streamable HTTP initialization.
Server capability negotiation and the MCP Apps bridge affect presentation.
OAuth access and intent execution use the same rules across hosts.
[MCP protocol release](https://blog.modelcontextprotocol.io/posts/2026-07-28/).
[MCP Apps extension](https://apps.extensions.modelcontextprotocol.io/api/documents/overview.html).

## Current MCP surface

The [MCP Coverage Matrix](../integrations/studioflow-mcp-read-coverage.md) maps
read and write tools to product capabilities, permissions, and verification. The
original read tool names and default inputs remain supported. MCP resources provide
`studioflow-analysis-guidance` and `studioflow-metric-interpretation`.
Prompts provide `daily-briefing`, `weekly-productivity-review`,
`project-health-assessment`, and `studioflow-diagnostics`; the
`team-workload-analysis` prompt is administrator-only. The read MCP Apps are
Daily briefing, Project health, and Productivity overview, each with a text
result fallback. Task, calendar and Finance tools use the shared Action review
card. Tool inputs and
results have bounded schemas and payloads.
With action consent, administrators can request tasks with milestone
deadlines and checklists, plus general calendar events, meetings and
presentations. Members can request status changes for assigned tasks and
comments on accessible tasks. All actions use the caller’s current permissions and the execution policy for that operation.

## Data and background work

MCP reads reuse StudioFlow's task, project, calendar, work-log, productivity,
and notification domain queries. Tools return bounded structured data and
StudioFlow deep links. User-authored labels and comments are untrusted input;
Finance and CRM tools require their domain scopes. Private HR notes are excluded.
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
| `STUDIOFLOW_AI_ORIGIN` | Canonical application origin; HTTPS except loopback development. MCP, OAuth, and receipt access require the configured host. An unset origin disables those routes. |
| `STUDIOFLOW_AI_SUPABASE_OAUTH_CLIENT_ID`, `STUDIOFLOW_AI_SUPABASE_OAUTH_CLIENT_SECRET` | Confidential native OAuth client used by the server broker. |
| `STUDIOFLOW_AI_DELEGATION_KEY` | Server-only AES-256-GCM session key used to protect delegated credentials and derive per-session read proof keys. |
| `STUDIOFLOW_AI_OAUTH_CLIENTS` | Optional JSON array of statically configured OAuth clients and exact redirects. |
| `STUDIOFLOW_AI_DCR_REDIRECT_URIS` | Space-delimited exact redirect allowlist for dynamic client registration. |
| `STUDIOFLOW_AI_ACTIONS_ENABLED` | Enables the action-consent surface. Defaults to false and requires a separate studio opt-in and connection consent. |

The [production runbook](../../integrations/studioflow-ai/production-runbook.md)
defines broker configuration, studio activation and rollback.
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
- User controls and receipts: `src/app/(app)/settings/ai-integrations/`.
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
