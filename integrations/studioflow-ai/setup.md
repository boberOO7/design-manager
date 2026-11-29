# StudioFlow AI integrations: activation and connection

This package is a setup guide and client configuration template. A working
connection requires a deployed StudioFlow application with OAuth configured.
No production deployment, remote migration, credentials, or client connection
has been performed as part of this repository change.

Local verification passed all five Playwright integration cases, including
four OAuth scenarios and a workflow covering all four actions, status
conflicts, and meeting attendees. It also passed 116 focused pgTAP assertions,
107 focused Vitest checks, and three MCP Apps sandbox preview cases. Hosted
ChatGPT, Codex, and Claude connector flows and host rendering remain to be
verified on the target environment.

## Operator activation checklist

Complete these steps for the target environment, in order:

1. Choose the canonical public StudioFlow origin and confirm it is served over
   HTTPS. Set `STUDIOFLOW_AI_ORIGIN` to that origin without a path, query, or
   trailing application route. HTTP is accepted only for loopback development.
2. Review the new `20261129*` AI integration migrations and apply them to the
   target database through the normal deployment process. This repository
   contains local migration files only; it does not assert that any remote
   database has them.
3. In Supabase Auth, provision/import the P-256 ES256 signing key used by the
   deployed environment. Put its matching private JWK in the server-only
   `STUDIOFLOW_AI_SUPABASE_SIGNING_JWK` variable. Never put this value in a
   browser variable, client package, or repository file. For local development
   only, set `STUDIOFLOW_AI_LOCAL_JWT_SECRET` to the local Supabase signing
   secret; do not copy a hosted signing secret to a local environment.
4. Make sure the existing server-only `SUPABASE_SECRET_KEY` is configured for
   guarded integration metadata RPCs. Keep `STUDIOFLOW_AI_ACTIONS_ENABLED`
   set to `false` during initial read-only activation.
5. Configure supported OAuth clients. ChatGPT uses client ID
   `https://chatgpt.com/oauth/client.json` and redirect
   `https://chatgpt.com/connector_platform_oauth_redirect`. Claude uses
   redirect `https://claude.ai/api/mcp/auth_callback`; configure its client ID
   in `STUDIOFLOW_AI_OAUTH_CLIENTS`. Add exact redirects for any other
   statically registered client there, or add exact callback URIs to
   `STUDIOFLOW_AI_DCR_REDIRECT_URIS` when enabling dynamic client registration.
   Do not use wildcard redirects. Static client records use `id`, `label`,
   `redirects`, and an optional SHA-256 `secretHash` as defined by the
   application schema.
6. Deploy the application and check the metadata endpoints:
   - `https://YOUR_STUDIOFLOW_HOST/.well-known/oauth-authorization-server`
   - `https://YOUR_STUDIOFLOW_HOST/.well-known/oauth-protected-resource/api/mcp`
   - MCP endpoint: `https://YOUR_STUDIOFLOW_HOST/api/mcp`
7. In StudioFlow, sign in as a studio administrator, open Settings → AI
   integrations, and enable tenant access. Connect an employee account with
   `studioflow:read`, then verify that its client sees only that account's
   RLS-visible data. Revoke the connection and verify access stops.
8. Record hosted connection results for each intended client separately. Local
   SDK or browser-flow checks do not verify the hosted ChatGPT, Codex, or Claude
   connector behavior. MCP Apps rendering also requires a host-side check.
9. Keep write actions disabled until the deployed authorization, exact-intent
   approval, duplicate handling, and user-facing result flow have been checked
   on the target. Enabling actions requires both
   `STUDIOFLOW_AI_ACTIONS_ENABLED=true` and an administrator's studio write
   opt-in. Each action still requires approval by the signed-in user in
   StudioFlow.

## User connection

Each person connects their own StudioFlow account. Use the MCP endpoint shown
in Settings → AI integrations. Begin with the `studioflow:read` grant. The
connection inherits the user's StudioFlow visibility; it does not grant access
to projects or data the user cannot already see.

### ChatGPT

In ChatGPT, add the deployed remote MCP endpoint as a custom connector and
complete the StudioFlow OAuth sign-in. The optional `plugin.json` and `mcp.json`
files in this directory are package templates for plugin-capable environments;
the `mcp.json` URL must be replaced with the canonical deployed endpoint.

### Codex

For Codex CLI, register the deployed endpoint with:

```sh
codex mcp add studioflow --url https://YOUR_STUDIOFLOW_HOST/api/mcp
```

Complete the OAuth browser flow when prompted. The standalone `mcp.json` entry
can be adapted for Codex clients that accept it. The Agent Skills under
`skills/` provide playbooks separately from MCP transport.

### Claude

In Claude.ai, add the deployed remote MCP endpoint as a custom connector and
complete the StudioFlow OAuth sign-in. For local Claude Code configuration,
replace the host in `claude-mcp-config.example.json` and merge its
`mcpServers.studioflow` entry into the existing `.mcp.json` or user settings;
preserve other configured servers.

## Local protocol development

Use `STUDIOFLOW_AI_ORIGIN=http://localhost:3000` with the local Supabase
environment and local JWT signing secret. Point a local MCP inspector or
SDK-based client at `http://localhost:3000/api/mcp`. Loopback HTTP is for local
development only. Hosted metadata and OAuth client settings should be checked
against the public HTTPS origin.

## Disable and rollback

To stop new connections, an administrator disables tenant access in Settings →
AI integrations. Set `STUDIOFLOW_AI_ACTIONS_ENABLED=false` to remove write
tools. Disable each user's daily digest preference in the same settings page;
revoke individual grants to invalidate their credentials. For an immediate
tenant-wide credential shutdown, disable tenant access and revoke active grants.

Application rollback does not undo database migrations. Preserve the AI
integration tables and notification history unless a separately reviewed
forward migration defines their removal. After rollback, keep tenant access
disabled and hosted credentials out of the environment until the application
and schema are compatible again.

## Client verification record

| Client / behavior | Evidence required before claiming hosted support | Current result |
| --- | --- | --- |
| MCP protocol and tool calls | SDK handshake, discovery, OAuth and scoped tool checks | Four OAuth browser scenarios, 116 focused pgTAP assertions, and 107 focused Vitest checks passed locally. Hosted verification remains pending. |
| Action approval and execution | Approve each supported action in StudioFlow and verify the resulting domain record | All five Playwright integration cases and 116 pgTAP assertions passed locally, including all four actions, a status conflict, and meeting attendees. |
| ChatGPT remote connector | Connect through the deployed origin, read a permitted result, then revoke | Pending deployment. |
| Codex MCP | Authenticate to the deployed origin, call a read tool, then revoke | Pending deployment. |
| Claude remote connector | Authenticate to the deployed origin, call a read tool, then revoke | Pending deployment. |
| MCP Apps host rendering | Open each app in the deployed client host at desktop and mobile sizes | Three sandbox preview cases passed locally; pending hosted client. |

Expired approval payloads are pruned every minute by the database job
scheduled in `20261129162300_ai_integration_prune_cadence.sql`. The job
clears payload text in bounded batches while retaining intent status and the
idempotency record. See [the architecture record](../../docs/architecture/studioflow-ai.md)
for the atomic write guard and data flow.
