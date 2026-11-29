# StudioFlow AI Integration Platform

Implementation record for `feature/studioflow-ai-integration`. Production and remote activation require a separate operator decision.

| Phase | Acceptance criteria | State and evidence |
| --- | --- | --- |
| 0 Architecture | Verify current product boundaries, official protocol/client contracts, tool inventory and threat model. Independent design review. | Complete. Repo and official source review done. Independent reviewer verified revised plan after four findings. |
| 1 Foundation | SDK handshake and tool calls, bounded input/output, deep links, calendar dates and canonical reads for seven domains. | Read catalog and transport implemented. Official SDK passed in-process Streamable HTTP, tool schema and payload smoke checks. Live account/data checks continue with Phase 2. |
| 2 OAuth | Browser consent, scoped isolated MCP tokens, discovery, expiry, rotation, revocation, tenant kill switch, current roles, audit and rate limits; local negative integration tests. | Pending. Writes stay unavailable until verified. |
| 3 Intelligence | Four business workflows and Codex diagnostics with portable skills, MCP resources/prompts and reported data gaps. | Pending. |
| 4 Actions | User approves exact intent in StudioFlow; scope is opt-in; existing workflow and notification consequences; duplicate/uncertain outcomes never silently repeat. | Pending Phase 2 security verification. |
| 5 MCP Apps | Three bounded sandbox views; host relay, accessible responsive UI, structured/text fallback and connector packages. | Pending. |
| 6 Automation | Four external recipes and an opt-in StudioFlow notification digest; local date, deduplication, cancellation, role/grant recheck. | Pending. |
| Final | Focused security/parity/protocol/browser/automation tests, lint/types/build, independent diff review, activation instructions and milestone commits. | Pending. |

## Architecture and permissions

Next.js Node Route Handler at `/api/mcp` uses the official v2 SDK per request. Its stable 2026-07-28 lifecycle and stateless 2025 handshake compatibility use the same factory. Lean JSON responses suit the current read and approval tools. Supabase Edge Functions would require porting the Next.js actor services and cookies; a separate service adds a deployment, token/identity handoff and cross-service coordination at this scale. Supabase's BYO MCP issues a Supabase access JWT; that JWT could carry existing direct RPC/table privileges, and the current OAuth server's standard scopes govern identity claims rather than application authorization.

StudioFlow hosts logically distinct OAuth authorization and resource services on its canonical origin. OAuth clients get random opaque MCP credentials. Server-only storage holds hashes, exact issuer/resource/client and fixed user/studio binding. A signed browser session with a fresh `auth.getUser()` and canonical membership is required for consent and for any action approval. Authorization code + S256, exact callback registration, state round-trip, authorization response `iss`, server-selected scopes, single-use codes and refresh rotation/reuse revocation protect the grant. Support explicitly configured clients, verified/pinned metadata identities where practical and restricted DCR for client compatibility. Access credentials are revocable short-lived bearers over TLS; theft enables replay for the remaining accepted lifetime, with server revocation and rate limits.

After validating a grant, the resource server constructs a short-lived **internal** Supabase actor JWT for the bound user. Node AsyncLocalStorage binds the same verified Supabase client to the membership resolver and nested domain reads for the duration of the request. `auth.getUser()` and the exact user/studio binding are checked again. Concurrent-actor tests cover context isolation. Production requires an imported ES256 signing key held by the server and tested on the target, and loopback local development supports the local HS256 key. The imported signing key is privileged and must be protected and independently revocable. Business data uses caller RLS. Integration metadata uses isolated service-only grants and guarded management paths. Reads are restricted at the transport to GET/HEAD on the configured Supabase origin, redirect disabled, through Auth verification and the Data API with an explicit allowlist for GET RPCs. The read projections omit side-effecting schedule refresh and timer-sync paths and share pure domain calculations. Integration audit/rate metadata are the only writes on the read path.

| Tool | Active member with read | Admin with read | Optional action scope and verified approval |
| --- | --- | --- | --- |
| `list_my_tasks` | Assigned or collaborating tasks, canonical personal visibility | Same | |
| `list_projects`, `project_health` | RLS-visible projects and workflow | Studio projects and workflow | |
| `list_calendar` | Visible events/deadlines; no private HR notes | Visible events/deadlines; no private HR notes | |
| `list_work_log`, `personal_productivity` | Own saved Work Log and actual activity | Own saved Work Log and actual activity | |
| `team_productivity` | | Authorized production/work statistics only | |
| `list_notifications` | Own, with an allowlist of metadata | Own, with an allowlist of metadata | |
| `daily_briefing`, `list_project_changes` | Personal and RLS-visible data | Same with admin project visibility | |
| Task create, status, calendar intent | | | Creation follows existing admin-only rules; task status follows assignee/admin and transition rules |
| Task comment | | | Add an append-only task comment with task RLS and display it in StudioFlow. Review decisions retain separate meaning. |

Data that contains user-authored labels is untrusted content. Bound queries, payloads and audit fields; avoid copying notes, email, private HR, CRM or Finance data. Records use links to existing StudioFlow routes. Europe/Kyiv anchors calendar and work rules. Scope and schema checks are enforced in code and live actor access is bounded by grants/RLS. Consent and action approval use same-origin browser POSTs and a server-bound exact request. The resource indicator is checked at authorization, token exchange and resource access. For actions use a durable single-claim intent and a browser-owned approval of the exact persisted payload. Revalidate scope, studio, actor, role and object at execution, and predicate status updates on the approved version/state in the actual update. If execution leaves an uncertain outcome, preserve the intent and prevent automatic re-execution. Automation uses the existing scheduler and notifications, with transactional deduplication and current eligibility.

## Decisions and source checks

- Workspace baseline was clean and four local commits ahead of origin. The feature branch inherits all four. Graphify CLI and index were removed from the repository in `f184769`; the active rules have no Graphify generation workflow. Evaluate the archived material only if useful for a narrow dependency map.
- Verified local Docker Supabase containers are healthy through read-only elevated inspection. A probe using the local signing key and loopback API confirmed that a 60-second internally minted `authenticated` JWT is accepted by both Auth `getUser` and the RLS-scoped Data API. Browser and SDK integration tests remain pending.
- Official MCP: [authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [v2 transport and compatibility](https://ts.sdk.modelcontextprotocol.io/v2/migration/support-2026-07-28), [MCP Apps resource and sandbox](https://apps.extensions.modelcontextprotocol.io/api/documents/overview.html).
- Current client documentation: [Claude remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), [OpenAI OAuth](https://developers.openai.com/plugins/build/auth), [OpenAI packaging](https://developers.openai.com/plugins/build/plugins), [Codex MCP](https://developers.openai.com/learn/docs-mcp). Documentation establishes supported capabilities; local client results are recorded separately.
- Supabase: [OAuth scopes](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows), [BYO MCP](https://supabase.com/docs/guides/ai-tools/byo-mcp), [imported signing keys](https://supabase.com/docs/guides/auth/signing-keys).
- [Agent Skills](https://agentskills.io/specification) supports portable playbooks without runtime duplication. [WebMCP](https://webmachinelearning.github.io/webmcp/) is a browser API draft, [A2A](https://a2a-protocol.org/latest/) models agent-to-agent delegation, and [Code Mode](https://blog.cloudflare.com/code-mode/) runs code against tool surfaces. The compact StudioFlow tool catalog and server-side scheduling do not require these three paths.
