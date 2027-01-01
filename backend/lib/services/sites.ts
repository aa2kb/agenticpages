import { and, eq } from "drizzle-orm";
import type { Context } from "hono";

import { sites, workspaces } from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import { forbidden, notFound } from "../helpers/errors";
import type { AppEnv, Bindings } from "../types";
import { atLeast, isWorkspaceAdmin, loadAccess, policyColumns, roleFor } from "./permissions";
import type { PageRole } from "./permissions";

/** The site's address on the platform domain, e.g. `docs.agenticpages.dev`. */
export const siteHost = (
  env: Pick<Bindings, "BASE_DOMAIN">,
  site: Pick<Site, "subdomain">,
): string => `${site.subdomain}.${env.BASE_DOMAIN}`;
/** Local dev (`BASE_DOMAIN=localhost`) serves sites over plain http on the dev server's port. */
export const siteUrl = (
  env: Pick<Bindings, "BASE_DOMAIN">,
  site: Pick<Site, "subdomain">,
): string =>
  env.BASE_DOMAIN === "localhost"
    ? `http://${siteHost(env, site)}:5199`
    : `https://${siteHost(env, site)}`;

/**
 * The site when the caller has at least `min` on it (docs/features/team-workspaces.md): `edit` to publish and
 * upload, `manage` to share, change access or delete. Anyone who can't even open it gets the same 404 as a missing
 * site, so ids can't be probed. Workspace members who can open it but not change it get 403; outsiders who can only
 * read it (a public, gated or shared page) get the 404 too, so the management API stays invisible to them.
 */
export async function requireSiteAccess(
  c: Context<AppEnv>,
  id: string,
  min: PageRole = "edit",
): Promise<Site> {
  return (await requirePage(c, id, min)).site;
}

/** Resolve the page and enforce the minimum role. */
export async function requirePage(
  c: Context<AppEnv>,
  id: string,
  min: PageRole = "view",
): Promise<{ site: Site; role: Exclude<PageRole, "none">; workspace: Workspace | null }> {
  const user = c.get("user");
  const [site] = await c
    .get("db")
    .select()
    .from(sites)
    .where(and(eq(sites.id, id), eq(sites.status, "active")))
    .limit(1);
  if (!site) throw notFound("No such site");
  const db = c.get("db");
  let ws: Workspace | null = null;
  if (site.workspaceId) {
    [ws = null] = await db
      .select(policyColumns)
      .from(workspaces)
      .where(eq(workspaces.id, site.workspaceId))
      .limit(1);
  }
  const access = await loadAccess(
    db,
    ws,
    { userId: user.id, email: user.email, platformAdmin: user.isAdmin },
    [site.id],
  );
  const role = roleFor(access, site);
  if (role === "none") throw notFound("No such site");
  if (!atLeast(role, min) && !access.wsRole && atLeast(min, "edit")) throw notFound("No such site");
  if (!atLeast(role, min)) {
    throw forbidden(
      min === "manage" ? "Only page managers can do this" : "You can't change this page",
    );
  }
  // A page link does not disclose the owner's private folder.
  if (
    site.folderId &&
    access.otherPersonal.has(site.folderId) &&
    !isWorkspaceAdmin(access.wsRole)
  ) {
    site.folderId = null;
  }
  return { site, role, workspace: ws };
}

/** R2 key of a file's bytes. Content-addressed, shared by every version of the site that has the same file. */
export const blobKey = (siteId: string, sha256: string): string => `s/${siteId}/${sha256}`;
