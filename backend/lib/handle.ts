import type { ExecutionContext } from "hono";

import { createApi } from "./app";
import { handleConsoleRequest } from "./console";
import { FALLTHROUGH_HEADER } from "./helpers/fallthrough-header";
import { classifyHost, hostnameOf } from "./helpers/hosts";
import { handleSiteRequest } from "./serve/site";
import type { Bindings } from "./types";

const api = createApi();

/** API paths on the apex and the app host. */
export const API_PREFIXES = [
  "/api/",
  "/mcp",
  "/llms.txt",
  "/llms-full.txt",
  "/skill.md",
  "/.well-known/skill.md",
  "/cli/",
  "/install.sh",
];

/** Docs pages that were removed, and where they now send readers (301). */
const DOC_REDIRECTS: Record<string, string> = {
  "/docs/injection": "/docs",
  "/docs/cli/injection": "/docs/cli",
};

/** A plain, uncached, unindexed 404 for the retired /app prefix. */
function appPrefixNotFound(request: globalThis.Request): Response {
  return new Response(request.method === "HEAD" ? null : "Not found", {
    status: 404,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

function redirectOrGone(
  request: globalThis.Request,
  bindings: Bindings,
  host: ReturnType<typeof classifyHost>,
): Response | null {
  const url = new URL(request.url);
  if (host.kind === "www") {
    return Response.redirect(`${bindings.PUBLIC_URL}${url.pathname}${url.search}`, 301);
  }
  const moved = host.kind === "apex" ? DOC_REDIRECTS[url.pathname.replace(/\/$/, "")] : undefined;
  if (moved) return Response.redirect(`${bindings.PUBLIC_URL}${moved}`, 301);
  // There is no /app route: the console sits at the root of the app host. /app, /app/ and /app/* answer a real 404
  // on the apex and the app host, before any trailing-slash redirect or SPA fallback (docs/architecture.md, "Hosts").
  if ((host.kind === "apex" || host.kind === "app") && /^\/(app|p)(\/|$)/i.test(url.pathname)) {
    return appPrefixNotFound(request);
  }

  return null;
}
/** The response for a request this app owns, or null to let Void answer (the docs pages, else the docs 404 page). */
export async function handleRequest(
  request: globalThis.Request,
  bindings: Bindings,
  ctx: ExecutionContext,
): Promise<Response | null> {
  const url = new URL(request.url);
  const host = classifyHost(hostnameOf(request), bindings);

  const early = redirectOrGone(request, bindings, host);
  if (early) return early;
  const owned = API_PREFIXES.some(
    (p) => url.pathname === p.replace(/\/$/, "") || url.pathname.startsWith(p),
  );
  if ((host.kind === "apex" || host.kind === "app") && owned) {
    return fetchApi(request, bindings, ctx);
  }
  // Every other host is a user host (<site>.<base domain> or a custom domain): the site server always answers.
  if (host.kind === "site" || host.kind === "custom") {
    return handleSiteRequest(request, bindings, { ctx, host });
  }
  // The app host's other pages are the console SPA (falls through to Void when it was not built).
  if (host.kind === "app" && ["GET", "HEAD"].includes(request.method)) {
    return handleConsoleRequest(request, bindings);
  }
  return null;
}

async function fetchApi(
  request: globalThis.Request,
  bindings: Bindings,
  ctx: ExecutionContext,
): Promise<Response | null> {
  // Two type packages declare clone(); this picks the Workers one.
  const source: { clone: () => Request } = request;
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const res = await api.fetch(hasBody ? source.clone() : request, bindings, ctx);
  return res.headers.has(FALLTHROUGH_HEADER) ? null : res;
}
