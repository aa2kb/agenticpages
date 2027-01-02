import type { Context } from "hono";

import { sites } from "../../db/schema";
import type { Site } from "../../db/schema";
import type { PageRow } from "../contracts/page-rows";
import type { z } from "../helpers/openapi";
import type { InheritedFrom } from "../services/inherited-from";
import type { PageRole } from "../services/permissions";
import { requireVisibleRole } from "../services/require-visible-role";
import { siteHost } from "../services/sites";
import { viewerUrl } from "../services/siteviews";
import type { AppEnv } from "../types";

export const accessFields = {
  id: sites.id,
  ownerId: sites.ownerId,
  status: sites.status,
  workspaceId: sites.workspaceId,
  accessLevel: sites.accessLevel,
  audienceRole: sites.audienceRole,
  folderId: sites.folderId,
  archivedAt: sites.archivedAt,
};
export const rowFields = {
  ...accessFields,
  name: sites.name,
  subdomain: sites.subdomain,
  kind: sites.kind,
  source: sites.source,
  activeVersion: sites.activeVersion,
  createdAt: sites.createdAt,
  updatedAt: sites.updatedAt,
};

type RowFacts = {
  role: PageRole;
  starred: boolean;
  workspace: string | null;
  /** Set for a page of a workspace the caller is not in. */
  external?: { workspaceName: string } | null;
  inheritedFrom?: InheritedFrom | null | undefined;
};

/** Serialize a page listing without the optional directory aggregates. */

export function pageRow(
  c: Context<AppEnv>,
  pageSite: Pick<Site, keyof typeof rowFields>,

  { role, starred, workspace, external = null, inheritedFrom = null }: RowFacts,
): z.infer<typeof PageRow> {
  const url = viewerUrl(c.env, pageSite, workspace);
  return {
    id: pageSite.id,
    name: pageSite.name,
    // Keep older clients compatible without deriving artwork from site details.
    artwork: { seed: 0, hue: 0, variant: 0, remote: false },
    subdomain: pageSite.subdomain,
    url: c.env.WORKSPACE_VIEWER === "1" ? url : `https://${siteHost(c.env, pageSite)}`,
    viewerUrl: url,
    kind: pageSite.kind,
    source: pageSite.source,
    folderId: pageSite.folderId,
    inheritedFrom,
    external,
    accessLevel: pageSite.accessLevel,
    audienceRole: pageSite.audienceRole,
    starred,
    role: requireVisibleRole(role),
    activeVersion: pageSite.activeVersion,
    archivedAt: pageSite.archivedAt?.toISOString() ?? null,
    createdAt: pageSite.createdAt.toISOString(),
    updatedAt: pageSite.updatedAt.toISOString(),
  };
}
