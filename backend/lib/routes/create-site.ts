import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import { sites, versions } from "../../db/schema";
import { createSite } from "../contracts/site-list";
import type { Db } from "../helpers/db";
import { badRequest, conflict, notFound } from "../helpers/errors";
import { randomId, newId } from "../helpers/ids";
import { isUniqueViolation } from "../helpers/is-unique-violation";
import { isReservedLabel, reservedExtra, siteNameProblem } from "../helpers/reserved";
import { siteView } from "../services/siteviews";
import { workspaceAddress } from "../services/subdomains";
import { logActivity, resolveWorkspace } from "../services/workspaces";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";
import { checkWorkspacePolicy } from "./check-workspace-policy";
import { folderForWrite } from "./folder-for-write";

const MAX_LABEL = 63;
const DERIVED_LABEL = 58;
const slugify = (text: string): string =>
  text
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036F]/g, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, MAX_LABEL)
    .replace(/-+$/, "");

function siteLabel(
  c: Context<AppEnv>,
  body: { subdomain?: string | undefined; name?: string | undefined },
): string {
  const extra = reservedExtra(c.env);
  let label = body.subdomain ?? (body.name ? slugify(body.name) : `site-${randomId(8)}`);
  // Preserve display titles even when the derived ID is reserved. Explicit IDs must match exactly.
  if (body.subdomain === undefined && isReservedLabel(label, extra)) {
    label = `page-${label.slice(0, DERIVED_LABEL).replace(/-+$/, "")}`;
  }
  const problem = siteNameProblem(label, extra);
  if (problem) {
    throw badRequest(
      body.subdomain ? problem : `${problem}. Pass a "subdomain" for the address`,
      "invalid_subdomain",
    );
  }

  return label;
}
async function reserveSite(
  db: Db,
  label: string,
  statement: ReturnType<typeof sql>,
): Promise<void> {
  const taken = (): ReturnType<typeof conflict> =>
    conflict(`The name "${label}" is already taken`, "name_taken");

  try {
    const inserted = await db.execute(statement);
    if ((inserted.rowCount ?? 0) === 0) throw taken();
  } catch (error) {
    if (isUniqueViolation(error)) throw taken();
    throw error;
  }
}
/** The workspace for the new site, when its policy allows the chosen audience. */
async function targetWorkspace(
  c: Context<AppEnv>,
  body: { workspaceId?: string | undefined; accessLevel?: string | undefined },
): Promise<WsAccess> {
  const ws = await resolveWorkspace(c, body.workspaceId ?? "current");
  checkWorkspacePolicy(ws.workspace, body.accessLevel);
  return ws;
}
/** Register site creation and initial version provisioning. */
export function registerCreateSite(api: OpenAPIHono<AppEnv>): void {
  api.openapi(createSite, async (c) => {
    const body = c.req.valid("json");
    const db = c.get("db");
    const user = c.get("user");
    const label = siteLabel(c, body);
    const hostname = `${label}.${c.env.BASE_DOMAIN}`;
    const ws = await targetWorkspace(c, body);
    const folderId = await folderForWrite(c, ws, { folderId: body.folderId, siteOwner: user.id });
    const id = newId("st");
    // Reserve the legacy host atomically against workspace renames and platform aliases.
    const now = Date.now();
    await reserveSite(
      db,
      label,
      sql`insert into sites
        (id, owner_id, name, description, subdomain, site_subdomain, active_version, analytics_enabled,
          workspace_id, folder_id, kind, source, access_level, created_at, updated_at)
        select ${id}, ${user.id}, ${body.name ?? label}, ${body.description ?? null}, ${label}, ${label}, 0,
          ${Number(body.analyticsEnabled ?? true)}, ${ws.workspace.id}, ${folderId}, ${body.kind ?? "website"},
          ${body.source ?? (c.get("via") === "api_key" ? "cli" : null)}, ${body.accessLevel ?? "private"}, ${now}, ${now}
        where not exists (select 1 from domains where hostname = ${hostname})
          and not exists (select 1 from workspaces where workspace_subdomain = ${label})`,
    );
    const [site] = await db.select().from(sites).where(eq(sites.id, id));
    if (!site) throw notFound();
    const [v0] = await db
      .insert(versions)
      .values({ id: newId("vr"), siteId: id, version: 0, createdBy: user.id })
      .returning();
    await logActivity(db, ws.workspace.id, {
      actorEmail: user.email,
      action: "created a page",
      targetType: "page",
      targetId: id,
      targetName: site.name,
    });
    return c.json(
      {
        site: {
          ...siteView(c.env, site, {
            currentVersion: v0,
            workspace: ws.workspace.workspaceSubdomain,
          }),
          ...workspaceAddress(c.env, site, ws.workspace),
        },
      },
      201,
    );
  });
}
