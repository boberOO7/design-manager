# Connect StudioFlow to Codex, Claude, or ChatGPT

Use `https://studio-flow.space/api/mcp` or the HTTPS endpoint provided by the operator for an isolated environment. Sign in with your own StudioFlow account and check the studio name on the consent page. You need an active administrator membership in an enabled studio. Each connection inherits your current StudioFlow permissions.

Write access is available when the operator enables MCP actions for the
studio. Connect with `studioflow:read` and `studioflow:write`, then select
**Allow this client to perform actions on my behalf**. Reconnect if you
authorized write access under the earlier StudioFlow approval flow. Existing
read permissions continue to work.

The standard catalog also supports `studioflow:crm`, `studioflow:confidential` and
`studioflow:finance:read`. To let an eligible client post financial records
or reversals, select both finance read and the separate **Allow financial
actions on my behalf** option for `studioflow:finance:write`.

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

For write access, choose **Copy write sign-in command** in the Codex setup panel and run it in a local terminal:

```sh
codex mcp login studioflow --scopes studioflow:read,studioflow:write
```

For future sign-ins from Codex settings, set `scopes = ["studioflow:read", "studioflow:write"]` in the same user-level TOML entry. Reopen the conversation or restart Codex if it still shows the previous tools.

## Claude Desktop and claude.ai

In Claude Desktop or claude.ai, open **Customize → Connectors → Add custom connector**. For Team or Enterprise, an authorized workspace owner first adds it in **Organization settings → Connectors → Add → Custom → Web**. Enter the StudioFlow MCP URL, pick **Sign in now**, and choose **Use Claude’s published identity** under OAuth client. StudioFlow accepts the exact remote connector callback `https://claude.ai/api/mcp/auth_callback`. Leave request headers empty. Each member selects **Connect** and authorizes their own account, then enables the connector from the chat's **Connectors** menu. [Claude custom connector setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

Claude Desktop opens StudioFlow sign-in and consent in your browser. Complete the browser flow, then return to the connector in Claude Desktop. The remote connector uses the same Claude account in both clients. Claude can also present its published identity with **Register automatically**. StudioFlow pins the client ID `https://claude.ai/oauth/mcp-oauth-client-metadata` to the callback above.

To create tasks or record your own task time, enable actions in **StudioFlow → Settings → AI integrations**, then connect as a studio administrator and select the write permission on the consent screen. Both tools are part of the standard catalog.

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

An admin or owner controls workspace exposure. In Business, custom MCP setup is restricted to admins and owners. In Enterprise/Edu, authorized members can connect or create according to workspace permissions, and admins or owners publish. For the retained Apps interface, use **Settings → Apps → Create** if authorized, or the workspace's **Apps → Create**. Connect your own account and review the discovered tools before testing. [ChatGPT custom MCP setup](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt), [OpenAI OAuth requirements](https://developers.openai.com/plugins/build/auth), [published client metadata](https://chatgpt.com/oauth/client.json).

The bundled `plugin.json` and `mcp.json` are read-only packaging templates. For a write-enabled plugin, set `extensions.com.openai.auth.baseScopes` in its `mcpServers.studioflow` entry to `["studioflow:read", "studioflow:write"]` before connecting. In that copy of `plugin.json`, include `Write` in `extensions.com.openai.interface.capabilities` and describe how actions are approved. After OAuth consent, check for `update_task_status` in the managed tool list and refresh the published catalog if the workspace uses a saved tool list.

## Verify and disconnect

Run `list_projects` and `list_my_tasks`; compare results with your StudioFlow account and open one deep link. A read-only grant exposes no application mutation tools. To revoke access, find the client in **StudioFlow → Settings → AI integrations** and expand it if it has multiple connections. Revoke the individual connection and verify the client loses access. Then remove the connection from the client. For Codex, `codex mcp logout studioflow` clears cached local OAuth credentials.

To verify ordinary write access, change a test task with
`update_task_status`, then check the result with `task_detail`. To verify a
financial posting or proposal, ask the client to prepare it, inspect the exact
preview in the conversation, and confirm or cancel there. When a host cannot
render the shared App, it can show the structured preview as text and call
`execute_action` or `cancel_action` with the unchanged intent reference.
`get_action_status` reads the receipt using the same connection. Retrying
with the same idempotency key preserves the original request. A proposal
receipt includes the PDF as an MCP resource for hosts that support retrieving it.

A dictated prompt enters the regular chat workflow when the client supports
dictation. ChatGPT Live documents access to eligible plugins and connected apps
and uses on-screen controls for actions that require approval on web and
mobile. StudioFlow-specific Live behavior, the hosted MCP App buttons, and PDF
presentation require a test in the target client and workspace.
[ChatGPT voice dictation](https://help.openai.com/en/articles/12168547-voice-dictation-faq).
[ChatGPT Voice](https://help.openai.com/en/articles/20001274-chatgpt-voice).
[Claude interactive connectors](https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude).

OAuth grants provide access for
up to 30 days. Supported clients can refresh automatically within that period.
The last-used time in StudioFlow reflects a successful tool call recorded for
that connection. Sign in again from the client after the grant expires.
Follow the [production runbook](production-runbook.md) for activation and
rollback.
