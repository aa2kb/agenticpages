import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, sql } from "drizzle-orm";

import { sites } from "../../db/schema";
import { archiveSite, restoreSite } from "../contracts/site-access";
import { requireRow } from "../helpers/require-row";
import { requirePage } from "../services/sites";
import { siteView } from "../services/siteviews";
import { logActivity } from "../services/workspaces";
import type { AppEnv } from "../types";

function registerArchive(api: OpenAPIHono<AppEnv>): void {
  api.openapi(archiveSite, async (c) => {
    const { site, workspace } = await requirePage(c, c.req.valid("param").id, "edit");
    const [rowResult] = await c
      .get("db")
      .update(sites)
      .set({
        archivedAt: site.archivedAt ?? new Date(),
        viewerEpoch: sql`${sites.viewerEpoch} + 1`,
      })
      .where(eq(sites.id, site.id))
      .returning();
    const row = requireRow(rowResult);
    await logActivity(c.get("db"), site.workspaceId, {
      actorEmail: c.get("user").email,
      action: "archived a page",
      targetType: "page",
      targetId: site.id,
      targetName: site.name,
    });
    return c.json(
      {
        site: siteView(
          c.env,
          { ...row, folderId: site.folderId },
          {
            currentVersion: undefined,
            workspace: workspace?.workspaceSubdomain,
          },
        ),
      },
      200,
    );
  });
}

/** Register archiving and restoration of sites. */
export function registerSiteArchive(api: OpenAPIHono<AppEnv>): void {
  registerArchive(api);
  api.openapi(restoreSite, async (c) => {
    const { site, workspace } = await requirePage(c, c.req.valid("param").id, "edit");
    const [rowResult] = await c
      .get("db")
      .update(sites)
      .set({ archivedAt: null })
      .where(eq(sites.id, site.id))
      .returning();
    const row = requireRow(rowResult);
    await logActivity(c.get("db"), site.workspaceId, {
      actorEmail: c.get("user").email,
      action: "restored a page",
      targetType: "page",
      targetId: site.id,
      targetName: site.name,
    });
    return c.json(
      {
        site: siteView(
          c.env,
          { ...row, folderId: site.folderId },
          {
            currentVersion: undefined,
            workspace: workspace?.workspaceSubdomain,
          },
        ),
      },
      200,
    );
  });
}
