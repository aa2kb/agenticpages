import { and, eq, isNull } from "drizzle-orm";

import { sites, workspaces } from "../../db/schema";
import { labelProblem } from "../services/subdomains";
import type { Bindings } from "../types";
import type { Hosting, UserHost } from "./delivery";
import { BASE_HEADERS, plain } from "./plain";
import { viewerShell } from "./viewer-shell";

function pageLabel(
  env: Bindings,
  url: URL,
  host: Extract<UserHost, { kind: "site" }>,
): string | null {
  const match = /^\/([^/]+)(\/.*)?$/.exec(url.pathname);
  if (
    url.protocol !== "https:" ||
    labelProblem(host.label, env) ||
    !match?.[1] ||
    labelProblem(match[1], env) ||
    match[2]?.startsWith("//") ||
    match[2]?.startsWith("/__ap/")
  ) {
    return null;
  }

  return match[1];
}
/** Serve the viewer shell only for an active page in the requested workspace. */

export async function workspaceEntry(
  { request, url, db, env }: Hosting,
  host: Extract<UserHost, { kind: "site" }>,
): Promise<Response> {
  const label = pageLabel(env, url, host);
  if (!label) return plain(env, "not_found");
  if (!["GET", "HEAD"].includes(request.method)) {
    return plain(env, "method_not_allowed", { allow: "GET, HEAD" });
  }
  const [page] = await db
    .select({ site: sites })
    .from(sites)
    .innerJoin(workspaces, eq(workspaces.id, sites.workspaceId))
    .where(
      and(
        eq(workspaces.workspaceSubdomain, host.label),
        eq(sites.subdomain, label),
        eq(sites.status, "active"),
        isNull(sites.archivedAt),
      ),
    )
    .limit(1);
  if (!page) return plain(env, "not_found");
  // The app Worker validates the exact workspace and page before allowing this frame ancestor.
  if (request.method === "HEAD") {
    return new Response(null, {
      headers: {
        ...BASE_HEADERS,
        "cache-control": "private, no-store",
        "x-ap-viewer": page.site.subdomain,
      },
    });
  }
  return viewerShell(request, env, page.site);
}
