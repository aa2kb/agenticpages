import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import type { Context } from "hono";

import { sites } from "../../db/schema";
import type { Site } from "../../db/schema";
import { updateSite, deleteSite } from "../contracts/site-settings";
import { badRequest, forbidden } from "../helpers/errors";
import { requirePage, requireSiteAccess } from "../services/sites";
import { siteView } from "../services/siteviews";
import { updateAddress, workspaceAddress } from "../services/subdomains";
import type { Changes } from "../services/subdomains";
import { logActivity, resolveWorkspace } from "../services/workspaces";
import type { AppEnv } from "../types";
import { currentVersion } from "./current-version";
import { folderForWrite } from "./folder-for-write";

async function logMove(c: Context<AppEnv>, site: Site): Promise<void> {
  await logActivity(c.get("db"), site.workspaceId, {
    actorEmail: c.get("user").email,
    action: "moved a page",
    targetType: "page",
    targetId: site.id,
    targetName: site.name,
  });
}
async function moveTarget(
  c: Context<AppEnv>,
  site: Site,
  folderId: string | null,
): Promise<string> {
  if (!site.workspaceId) throw badRequest("This page isn't in a workspace");
  const ws = await resolveWorkspace(c, site.workspaceId);
  return folderForWrite(c, ws, { folderId, siteOwner: site.ownerId });
}
function registerUpdateSite(api: OpenAPIHono<AppEnv>): void {
  api.openapi(updateSite, async (c) => {
    const body = c.req.valid("json");
    if (Object.keys(body).length === 0) throw badRequest("Send at least one field to change");
    const { site, role, workspace } = await requirePage(
      c,
      c.req.valid("param").id,
      body.siteSubdomain === undefined ? "edit" : "manage",
    );
    if (body.siteSubdomain !== undefined && !workspace) {
      throw badRequest("This site needs a workspace first");
    }
    const set: Changes<Site> = { ...body, folderId: undefined };
    if (body.folderId !== undefined) {
      if (role !== "manage") throw forbidden("Only managers can move sites between drives");
      set.folderId = await moveTarget(c, site, body.folderId);
    }
    const row = await updateAddress(c.get("db"), c.env, { current: site, changes: set });
    if (body.folderId !== undefined) await logMove(c, site);
    return c.json(
      {
        site: {
          ...siteView(
            c.env,
            { ...row, folderId: set.folderId ?? site.folderId },
            {
              currentVersion: await currentVersion(c.get("db"), row),
              workspace: workspace?.workspaceSubdomain,
            },
          ),
          ...workspaceAddress(c.env, row, workspace),
          role,
        },
      },
      200,
    );
  });
}

/** Register updates and deletion of a managed site. */
export function registerSiteSettings(api: OpenAPIHono<AppEnv>): void {
  registerUpdateSite(api);
  api.openapi(deleteSite, async (c) => {
    const site = await requireSiteAccess(c, c.req.valid("param").id, "manage");
    await c.get("db").update(sites).set({ status: "deleted" }).where(eq(sites.id, site.id));
    await logActivity(c.get("db"), site.workspaceId, {
      actorEmail: c.get("user").email,
      action: "deleted a page",
      targetType: "page",
      targetId: site.id,
      targetName: site.name,
    });
    return c.json({ ok: true as const }, 200);
  });
}
