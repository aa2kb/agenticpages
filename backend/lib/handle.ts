import { createApi, FALLTHROUGH_HEADER } from "./app";
import { handleConsoleRequest } from "./console";
import { classifyHost, hostnameOf } from "./helpers/hosts";
import { handleSiteRequest } from "./serve/site";
import type { Bindings } from "./types";

const api = createApi();
type Ctx = Pick<ExecutionContext, "waitUntil" | "passThroughOnException">;

/** API paths on the apex and the app host. */
const API_PREFIXES = ["/api/", "/mcp", "/llms.txt", "/llms-full.txt", "/skill.md", "/.well-known/skill.md", "/cli/", "/install.sh"];

/** Docs pages that were removed, and where they now send readers (301). */
const DOC_REDIRECTS: Record<string, string> = { "/docs/injection": "/docs", "/docs/cli/injection": "/docs/cli" };

/** The response for a request this app owns, or null when Void's pages should serve it. */
export async function handleRequest(request: globalThis.Request, env: unknown, ctx: Ctx): Promise<Response | null> {
  const e = env as Bindings;
  const url = new URL(request.url);
  const host = classifyHost(hostnameOf(request), e);

  if (host.kind === "www") return Response.redirect(`${e.PUBLIC_URL}${url.pathname}${url.search}`, 301);
  const moved = host.kind === "apex" ? DOC_REDIRECTS[url.pathname.replace(/\/$/, "")] : undefined;
  if (moved) return Response.redirect(`${e.PUBLIC_URL}${moved}`, 301);
  // There is no /app route: the console sits at the root of the app host. Old /app links on the apex or the app
  // host move to the matching app host path (docs/architecture.md, "Hosts").
  const appPath = (host.kind === "apex" || host.kind === "app") && /^\/app(\/|$)/.test(url.pathname) ? url.pathname.slice(4) || "/" : null;
  if (appPath) return Response.redirect(`${e.APP_URL}${appPath}${url.search}`, 301);
  const owned = API_PREFIXES.some((p) => url.pathname === p.replace(/\/$/, "") || url.pathname.startsWith(p));
  if ((host.kind === "apex" || host.kind === "app") && owned) {
    const hasBody = request.method !== "GET" && request.method !== "HEAD";
    const res = await api.fetch((hasBody ? request.clone() : request) as unknown as Request, e, ctx as ExecutionContext);
    return res.headers.has(FALLTHROUGH_HEADER) ? null : res;
  }
  // Every other host is a user host (<site>.<base domain> or a custom domain): the site server always answers.
  if (host.kind === "site" || host.kind === "custom") return handleSiteRequest(request, e, ctx, host);
  // The app host's other pages are the console SPA (falls through to Void when it was not built).
  if (host.kind === "app" && (request.method === "GET" || request.method === "HEAD")) return handleConsoleRequest(request, e);
  return null;
}
