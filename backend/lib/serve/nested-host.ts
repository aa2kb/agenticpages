import { and, eq, isNull } from "drizzle-orm";

import { sites, workspaces } from "../../db/schema";
import { labelProblem, workspaceAddress } from "../services/subdomains";
import type { Bindings } from "../types";
import type { Hosting, UserHost } from "./delivery";
import { plain } from "./plain";

function nestedLabels(
  env: Bindings,
  hostname: string,
  url: URL,
): { name: string; workspace: string } | null {
  const parts = hostname.split(".");
  const [name, workspace] = parts;
  if (
    parts.length !== 2 ||
    !name ||
    !workspace ||
    labelProblem(name, env) ||
    labelProblem(workspace, env) ||
    url.pathname.startsWith("/__ap/") ||
    url.protocol !== "https:"
  ) {
    return null;
  }

  return { name, workspace };
}
/** Redirect a verified nested domain only if its site and workspace are both active. */

export async function nestedHost(
  { env, db, url, request }: Hosting,
  host: Extract<UserHost, { kind: "custom" }>,
  suffix: string,
): Promise<Response> {
  if (env.WORKSPACE_VIEWER === "1") return plain(env, "not_found");
  const labels = nestedLabels(env, host.hostname.slice(0, -suffix.length), url);
  if (!labels) return plain(env, "not_found");
  const { name, workspace } = labels;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return plain(env, "method_not_allowed", { allow: "GET, HEAD" });
  }
  const [row] = await db
    .select({ site: sites, workspace: workspaces })
    .from(workspaces)
    .innerJoin(sites, eq(sites.workspaceId, workspaces.id))
    .where(
      and(
        eq(workspaces.workspaceSubdomain, workspace),
        eq(sites.siteSubdomain, name),
        eq(sites.status, "active"),
        isNull(sites.archivedAt),
      ),
    )
    .limit(1);
  if (!row || !workspaceAddress(env, row.site, row.workspace).workspaceSiteReady) {
    return plain(env, "not_found");
  }
  return Response.redirect(
    `https://${row.site.subdomain}${suffix}${url.pathname}${url.search}`,
    302,
  );
}
