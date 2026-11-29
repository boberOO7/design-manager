# Connect StudioFlow to Codex, Claude, or ChatGPT

Use `https://studio-flow.space/api/mcp` after the operator enables the read-only pilot. Use the HTTPS endpoint provided by the operator if testing an isolated environment. Sign in with your own StudioFlow account, check the studio name on the consent page, and approve `studioflow:read`. Each connection inherits the user's current StudioFlow permissions.

## Codex CLI

For Codex 0.172.0, select dynamic client registration (DCR). Codex discovers the OAuth resource and registers an exact loopback callback with a temporary port. In this version, adding `--oauth-resource` sends the resource twice and causes consent to fail. If Codex needs to authorize again, pass the same registration option.

```sh
studioflow_endpoint=https://studio-flow.space/api/mcp
codex mcp add studioflow --url "$studioflow_endpoint" --oauth-client-registration dcr

# If add did not complete OAuth, or to connect again
codex mcp login studioflow --oauth-client-registration dcr --scopes studioflow:read
codex mcp list
```

Open Codex and run `/mcp`, then ask it to call `list_projects`. For a headless terminal, add `--no-browser` to the login command. Open the printed authorization URL and paste the full callback URL into the terminal. Select DCR even if your Codex version offers CIMD automatically. The server currently pins the ChatGPT CIMD identity and uses exact registration for Codex. [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli), [configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference).

## Claude

On Claude web, open **Customize → Connectors → Add custom connector**. For Team or Enterprise, an authorized workspace owner first adds it in **Organization settings → Connectors → Add → Custom → Web**. Enter the StudioFlow MCP URL, pick **Sign in now**, and select **Register automatically** under OAuth client. StudioFlow accepts the exact Claude web callback `https://claude.ai/api/mcp/auth_callback`. Leave request headers empty. Each member selects **Connect** and authorizes their own account, then enables the connector from the chat's **Connectors** menu. [Claude custom connector setup](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp).

For **Claude Code**, the operator first sets the following public client in the server-side `STUDIOFLOW_AI_OAUTH_CLIENTS` JSON array. Preserve any other approved entries in that array.

```json
[
  {
    "id": "studioflow-claude-code",
    "label": "Claude Code",
    "redirects": ["http://localhost:43124/callback"]
  }
]
```

On Claude Code 2.1.283, use the client ID and exact port. The port must be free locally.

```sh
claude mcp add --transport http --client-id studioflow-claude-code \
  --callback-port 43124 studioflow https://studio-flow.space/api/mcp
claude mcp login studioflow
claude mcp get studioflow
```

You can also merge the entry from `claude-mcp-config.example.json` into your own `.mcp.json` after replacing the host. Use `/mcp` in Claude Code to check the connection and call a read tool. The pre-registered client overrides automatic selection of Claude Code's CIMD identity. [Claude Code MCP authentication](https://code.claude.com/docs/en/mcp#authenticate-with-remote-mcp-servers).

## ChatGPT web

In **Plugins → + → Add custom MCP server**, enter the public HTTPS MCP endpoint and select **OAuth → Client ID Metadata Document (CIMD)** when choosing registration. Create the plugin and review the discovered tools. This uses the public client `https://chatgpt.com/oauth/client.json` with token endpoint auth method `none` and the stable redirect `https://chatgpt.com/connector_platform_oauth_redirect`. StudioFlow advertises RFC 9207 issuer identification and pins this redirect. If the management screen shows a connection-specific callback or a different client ID, stop and recheck the mode and the two discovery documents before authorizing.

An admin or owner controls workspace exposure. In Business, custom MCP setup is restricted to admins and owners. In Enterprise/Edu, authorized members can connect or create according to workspace permissions, and admins or owners publish. For the retained Apps interface, use **Settings → Apps → Create** if authorized, or the workspace's **Apps → Create**. Keep any pilot connection private or restricted to its participants. Review the read-only tool list and connect your own account before testing. The bundled `plugin.json` and `mcp.json` are optional packaging templates. [ChatGPT custom MCP setup](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt), [OpenAI OAuth requirements](https://developers.openai.com/plugins/build/auth), [published client metadata](https://chatgpt.com/oauth/client.json).

## Verify and disconnect

Run `list_projects` and `list_my_tasks`; compare results with your StudioFlow account and open one deep link. A read-only grant exposes no application mutation tools. Revoke in **StudioFlow → Settings → AI integrations** and verify the client loses access. Then remove the connection from the client. For Codex, `codex mcp logout studioflow` clears cached local OAuth credentials.

Codex CLI 0.172.0 completed local OAuth with the Supabase-backed StudioFlow broker, listed the read-only tools, and called `list_projects` through Codex App Server. The earlier Claude Code check covered discovery, callback and exchange parameters. Hosted sign-in, refresh, revocation and MCP Apps rendering still require testing on each intended host. Follow the [production runbook](production-runbook.md) for activation and rollback.
