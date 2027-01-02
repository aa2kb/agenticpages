import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, sql } from "drizzle-orm";

import { sites } from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import { setAccess } from "../contracts/site-access";
import { badRequest, forbidden } from "../helpers/errors";
import { requireRow } from "../helpers/require-row";
import { requirePage } from "../services/sites";
import { siteView } from "../services/siteviews";
import { logActivity } from "../services/workspaces";
import type { AppEnv } from "../types";
import { currentVersion } from "./current-version";

function checkWorkspacePolicy(ws: Workspace, accessLevel: string | undefined): void {
  if (!ws.clientAccess && (accessLevel === "public" || accessLevel === "gated")) {
    throw forbidden(
      "Client access is off in this workspace: pages can't be public or open to any email",
    );
  }
  if (accessLevel === "domain" && !(ws.domainVerifiedAt && ws.domainSharing)) {
    throw badRequest(
      "Verify the workspace's domain and turn on domain sharing first",
      "domain_sharing_off",
    );
  }
}
function checkAccessLevel(site: Site, ws: Workspace | null, accessLevel: string | undefined): void {
  if (site.workspaceId) {
    if (ws) checkWorkspacePolicy(ws, accessLevel);
  } else if (accessLevel === "workspace" || accessLevel === "domain") {
    throw badRequest("This page isn't in a workspace");
  }
}
/** Register changes to page audience and comment access. */
export function registerSiteAccess(api: OpenAPIHono<AppEnv>): void {
  api.openapi(setAccess, async (c) => {
    const { accessLevel, audienceRole, commentVisibility, commentsEnabled } = c.req.valid("json");
    if (
      [accessLevel, audienceRole, commentVisibility, commentsEnabled].every((v) => v === undefined)
    ) {
      throw badRequest("Choose an access or comment setting");
    }
    const { site, workspace: ws } = await requirePage(c, c.req.valid("param").id, "manage");
    const db = c.get("db");
    checkAccessLevel(site, ws, accessLevel);
    const changed = accessLevel !== undefined && site.accessLevel !== accessLevel;
    const [rowResult] = await db
      .update(sites)
      .set({
        accessLevel,
        commentsEnabled,
        ...(audienceRole ? { audienceRole } : {}),
        ...(commentVisibility === undefined ? {} : { commentVisibility }),
        ...(changed ? { viewerEpoch: sql`${sites.viewerEpoch} + 1` } : {}),
      })
      .where(eq(sites.id, site.id))
      .returning();
    const row = requireRow(rowResult);
    if (changed) {
      await logActivity(db, site.workspaceId, {
        actorEmail: c.get("user").email,
        action: `changed access to ${accessLevel}`,
        targetType: "page",
        targetId: site.id,
        targetName: site.name,
      });
    }
    return c.json(
      {
        site: siteView(
          c.env,
          { ...row, folderId: site.folderId },
          {
            currentVersion: await currentVersion(c.get("db"), row),
            workspace: ws?.workspaceSubdomain,
          },
        ),
      },
      200,
    );
  });
}
