import "server-only";

import { isIP } from "node:net";

export function trustedRateSource(headers: Headers, loopback: boolean, vercel = process.env.VERCEL === "1") {
  if (vercel) {
    // The platform sets this independently of client-supplied forwarding headers.
    const source = headers.get("x-vercel-forwarded-for")?.trim();
    if (source && isIP(source)) return source;
  }
  if (loopback) return "local";
  return null;
}
