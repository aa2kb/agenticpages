import { eq } from "drizzle-orm";

import { workspaces } from "../../db/schema";
import { workspaceViewerUrl } from "../services/subdomains";
import type { Delivery } from "./delivery";
import { BASE_HEADERS, plain } from "./plain";
import { viewerShell } from "./viewer-shell";

function redirectViewer(
  { env, site, url }: Delivery,
  workspace: string | null | undefined,
): Response {
  const root = workspaceViewerUrl(env, site.subdomain, workspace);
  if (!root || url.pathname.startsWith("//")) return plain(env, "not_found");
  const location = root + (url.pathname === "/" ? "" : url.pathname) + url.search;
  return new Response(null, {
    status: 302,
    headers: { ...BASE_HEADERS, location, "cache-control": "no-store" },
  });
}

/** Choose the viewer host and preserve the original path and query string. */

export async function viewerEntry(delivery: Delivery, suffix: string): Promise<Response> {
  const { request, env, site, url, db } = delivery;
  if (!["GET", "HEAD"].includes(request.method)) return plain(env, "method_not_allowed");
  if (url.pathname.startsWith("/__ap/")) return plain(env, "not_found");
  if (env.WORKSPACE_VIEWER === "1") {
    if (!site.workspaceId) return plain(env, "not_found");
    const [ws] = await db
      .select({ label: workspaces.workspaceSubdomain })
      .from(workspaces)
      .where(eq(workspaces.id, site.workspaceId))
      .limit(1);
    return redirectViewer(delivery, ws?.label);
  }
  if (url.hostname !== site.subdomain + suffix) {
    return Response.redirect(`https://${site.subdomain}${suffix}${url.pathname}${url.search}`, 302);
  }
  return viewerShell(request, env, site);
}
