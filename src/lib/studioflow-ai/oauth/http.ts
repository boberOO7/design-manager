import "server-only";

import { singleOAuthParameters } from "./parameters";

const oauthHeaders = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
};

const oauthDescriptions: Record<string, string> = {
  invalid_request: "The sign-in request is incomplete. Start again from your AI client.",
  invalid_client: "StudioFlow could not verify the AI client. Check its connection settings and try again.",
  invalid_client_metadata: "StudioFlow could not register the AI client. Check its OAuth settings.",
  invalid_redirect_uri: "StudioFlow does not recognize the return address for this AI client.",
  invalid_grant: "This connection has expired or was revoked. Reconnect from your AI client.",
  invalid_target: "Use the StudioFlow server URL shown in AI integrations.",
  invalid_scope: "This StudioFlow connection supports read access only.",
  unsupported_grant_type: "Reconnect from your AI client to sign in to StudioFlow.",
  temporarily_unavailable: "StudioFlow could not complete sign-in right now. Try again in a moment.",
};

export function oauthError(error: string, status = 400, headers?: HeadersInit) {
  return Response.json({ error, error_description: oauthDescriptions[error] }, { status, headers: { ...oauthHeaders, ...headers } });
}

export function oauthJson(value: unknown, status = 200) {
  return Response.json(value, { status, headers: oauthHeaders });
}

async function readLimitedText(request: Request | Response, maxBytes = 8192): Promise<string | null> {
  if (Number(request.headers.get("Content-Length")) > maxBytes || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let totalLength = 0;
  let result = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return result + decoder.decode();
      totalLength += value.byteLength;
      if (totalLength > maxBytes) {
        await reader.cancel();
        return null;
      }
      result += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function readOAuthForm(request: Request) {
  if (request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/x-www-form-urlencoded") {
    return null;
  }
  const contents = await readLimitedText(request);
  return contents === null ? null : singleOAuthParameters(new URLSearchParams(contents));
}

export async function readOAuthJson(request: Request | Response): Promise<unknown> {
  if (request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return null;
  const contents = await readLimitedText(request);
  if (contents === null) return null;
  try {
    return JSON.parse(contents);
  } catch {
    return null;
  }
}
