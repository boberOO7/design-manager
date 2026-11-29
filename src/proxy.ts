import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "./lib/supabase/proxy";
import { isProjectsPrefetchRequest, PROJECTS_PREFETCH_HEADER } from "./lib/projects-prefetch-request";
import { getAiIntegrationConfig, MCP_PATH } from "./lib/studioflow-ai/config";

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const aiProtocolRoute = pathname === MCP_PATH || pathname.startsWith("/.well-known/oauth-")
    || pathname.startsWith("/api/integrations/ai/oauth/");
  const aiBrowserRoute = pathname === "/oauth/authorize" || pathname.startsWith("/settings/ai-integrations/actions/");
  if (aiProtocolRoute || aiBrowserRoute) {
    const ai = getAiIntegrationConfig();
    // Direct Vercel deployment URLs may still be public after the domain moves.
    if (!ai || request.headers.get("Host")?.toLowerCase() !== new URL(ai.origin).host) {
      return new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, no-store" } });
    }
    if (aiProtocolRoute) return NextResponse.next();
  }
  // Server integrations authenticate signatures/bearers independently of cookies.
  if (["/api/integrations/meta-leads/webhook", "/api/integrations/meta-leads/worker",
    "/api/integrations/space-design/leads"].includes(pathname)) {
    return NextResponse.next();
  }
  request.headers.delete(PROJECTS_PREFETCH_HEADER);
  if (isProjectsPrefetchRequest(request.nextUrl.pathname, request.method, request.headers)) {
    request.headers.set(PROJECTS_PREFETCH_HEADER, "1");
  }
  // Public capability routes need no auth refresh and must never leak tokens via referrers/cache.
  const shortSurvey = request.nextUrl.pathname.startsWith("/f/");
  if (shortSurvey || request.nextUrl.pathname.startsWith("/survey/") || request.nextUrl.pathname.startsWith("/api/feedback/")) {
    const destination = request.nextUrl.clone();
    destination.pathname = destination.pathname.replace(/^\/f\//, "/survey/");
    const response = shortSurvey ? NextResponse.rewrite(destination) : NextResponse.next();
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    const preview = request.nextUrl.pathname === "/survey/preview";
    response.headers.set("X-Frame-Options", preview ? "SAMEORIGIN" : "DENY");
    response.headers.set("Content-Security-Policy", preview ? "frame-ancestors 'self'" : "frame-ancestors 'none'");
    return response;
  }
  const response = await updateSession(request);
  if (aiBrowserRoute || pathname === "/settings/ai-integrations") {
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    response.headers.set("X-Frame-Options", "DENY");
    response.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|sw\\.js$|manifest\\.webmanifest$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"],
};
