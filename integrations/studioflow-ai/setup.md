# Connect StudioFlow to Codex, Claude, or ChatGPT

Use `https://studio-flow.space/api/mcp` after the operator enables the read-only pilot. Use the HTTPS endpoint provided by the operator if testing an isolated environment. Sign in with your own StudioFlow account, check the studio name on the consent page, and approve `studioflow:read`. Each connection inherits the user's current StudioFlow permissions.

When the operator enables Coverage 3.0, clients that request optional OAuth
scopes can request sensitive access during a new connection. Use
`studioflow:crm` for sales and lead quotes, `studioflow:confidential` for
eligible contractor, equipment, submissions and feedback flows, and
`studioflow:finance:read` for Finance reports and records. Write tools require
`studioflow:write` when the tenant has enabled actions. Finance writes also
require `studioflow:finance:read` and `studioflow:finance:write`. Each write
returns a StudioFlow approval link. After approving there, use
`get_action_status` from the same connection to read the result. Existing
grants keep the access they previously approved.

## Codex desktop app

In **StudioFlow → Settings → AI integrations**, open **Codex** and choose
**Copy prompt**. Paste it into Codex on the computer where you want to connect,
then sign in and approve read access when the browser opens.

For manual setup, open **Settings → MCP servers → Add server**. Choose **Streamable HTTP**, name
the server StudioFlow, and paste the MCP URL. Save and restart when prompted.
In **MCP servers**, choose **Authenticate**, sign in to StudioFlow, and approve
read access. Open a new conversation and ask Codex to list your StudioFlow
projects.

You can also add this to `config.toml` or copy the snippet for your environment
from **StudioFlow → Settings → AI integrations**.

```toml
[mcp_servers.studioflow]
url = "https://studio-flow.space/api/mcp"
```

Codex discovers the server and selects its published CIMD identity
automatically. To add it from the CLI, run
`codex mcp add studioflow --url https://studio-flow.space/api/mcp`.
Use `codex mcp login studioflow` if sign-in did not start.
[Codex MCP setup](https://learn.chatgpt.com/docs/extend/mcp?surface=app).

## Claude

On Claude web, open **Customize → Connectors → Add custom connector**. For Team or Enterprise, an authorized workspace owner first adds it in **Organization settings → Connectors → Add → Custom → Web**. Enter the StudioFlow MCP URL, pick **Sign in now**, and select **Register automatically** under OAuth client. StudioFlow accepts the exact Claude web callback `https://claude.ai/api/mcp/auth_callback`. Leave request headers empty. Each member selects **Connect** and authorizes their own account, then enables the connector from the chat's **Connectors** menu. [Claude custom connector setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

## Claude Code

In **StudioFlow → Settings → AI integrations**, open **Claude Code** and choose
**Copy prompt**. Paste it into Claude Code on the computer where you want to
connect. Complete the browser sign-in when Claude Code asks.

For manual setup, use the user scope so the entry is available across projects.

```sh
claude mcp add --transport http --scope user studioflow https://studio-flow.space/api/mcp
claude mcp login studioflow
```

You can also merge the [example config](claude-mcp-config.example.json) into the
user-level `mcpServers` in `~/.claude.json` and select **Authenticate** for
StudioFlow in `/mcp`. [Claude Code MCP setup](https://code.claude.com/docs/en/mcp).

## ChatGPT web

In **Plugins → + → Add custom MCP server**, enter the public HTTPS MCP endpoint and select **OAuth → Client ID Metadata Document (CIMD)** when choosing registration. Create the plugin and review the discovered tools. This uses the public client `https://chatgpt.com/oauth/client.json` with token endpoint auth method `none` and the stable redirect `https://chatgpt.com/connector_platform_oauth_redirect`. StudioFlow advertises RFC 9207 issuer identification and pins this redirect. If the management screen shows a connection-specific callback or a different client ID, stop and recheck the mode and the two discovery documents before authorizing.

An admin or owner controls workspace exposure. In Business, custom MCP setup is restricted to admins and owners. In Enterprise/Edu, authorized members can connect or create according to workspace permissions, and admins or owners publish. For the retained Apps interface, use **Settings → Apps → Create** if authorized, or the workspace's **Apps → Create**. Keep any pilot connection private or restricted to its participants. Review the read-only tool list and connect your own account before testing. The bundled `plugin.json` and `mcp.json` are optional packaging templates. [ChatGPT custom MCP setup](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt), [OpenAI OAuth requirements](https://developers.openai.com/plugins/build/auth), [published client metadata](https://chatgpt.com/oauth/client.json).

## Verify and disconnect

Run `list_projects` and `list_my_tasks`; compare results with your StudioFlow account and open one deep link. A read-only grant exposes no application mutation tools. Revoke in **StudioFlow → Settings → AI integrations** and verify the client loses access. Then remove the connection from the client. For Codex, `codex mcp logout studioflow` clears cached local OAuth credentials.

The pilot requires an approved StudioFlow account and grants read access for
up to 30 days. Supported clients can refresh automatically within that period.
The last-used time in StudioFlow reflects a successful tool call recorded for
that connection. Sign in again from the client after the grant expires.
Follow the [production runbook](production-runbook.md) for activation and
rollback.
