import type { Context } from "hono";

import type { Site } from "../../db/schema";
import type { AppEnv } from "../types";
import type { PageRole } from "./permissions";
import { requirePage } from "./require-page";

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
  const { site } = await requirePage(c, id, min);
  return site;
}

export { blobKey } from "./blob-key";
export { requirePage } from "./require-page";
export { siteHost } from "./site-host";
export { siteUrl } from "./site-url";
