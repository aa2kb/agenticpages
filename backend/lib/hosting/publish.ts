import { and, eq } from "drizzle-orm";

import type { Site, Version } from "../../db/schema";
import { files, folders, sites, versions, workspaces } from "../../db/schema";
import { createDb, transaction } from "../helpers/db";
import { badRequest, conflict } from "../helpers/errors";
import { siteHost } from "../services/sites";
import type { Bindings } from "../types";
import { publishAssets } from "./publish-assets";
import type { Route } from "./router";
import { prefixOf, validRoute } from "./router";

type Asset = typeof files.$inferSelect;
type Destination = { workspace: string; drive: string };
type Build = { site: Site; version: Version; userId: string; expectedActive?: number | undefined };
async function publicationTarget(
  env: Bindings,
  { site, version }: Build,
): Promise<{ record: Destination; prefix: string }> {
  const db = createDb(env.DB);
  const [record] = await db
    .select({ drive: folders.id, workspace: workspaces.id })
    .from(sites)
    .innerJoin(workspaces, eq(workspaces.id, sites.workspaceId))
    .innerJoin(folders, and(eq(folders.workspaceId, workspaces.id), eq(folders.id, sites.folderId)))
    .innerJoin(versions, eq(versions.siteId, sites.id))
    .where(
      and(
        eq(sites.id, site.id),
        eq(versions.id, version.id),
        eq(folders.kind, "drive"),
        eq(workspaces.clientAccess, true),
        eq(sites.status, "active"),
        eq(sites.accessLevel, "public"),
      ),
    );
  if (!record || site.archivedAt || site.sandbox || site.bodyEnabled || site.headEnabled) {
    throw badRequest("This site needs authenticated delivery");
  }
  const route: Route = {
    workspaceId: record.workspace,
    driveId: record.drive,
    siteId: site.id,
    mode: "static",
    status: "active",
    visibility: "public",
  };
  if (!validRoute(route)) throw badRequest("Invalid publication target");
  const prefix = prefixOf(route);

  return { record, prefix };
}
function requiresAuth(site: Site): boolean {
  return (
    site.archivedAt !== null ||
    site.accessLevel !== "public" ||
    site.sandbox ||
    site.bodyEnabled ||
    site.headEnabled
  );
}
function recheck(
  live: Site | undefined,
  record: Destination,
  { site, expectedActive }: Build,
): void {
  if (
    live?.status !== "active" ||
    requiresAuth(live) ||
    live.folderId !== record.drive ||
    live.workspaceId !== record.workspace ||
    live.subdomain !== site.subdomain ||
    (expectedActive !== undefined && live.activeVersion !== expectedActive)
  ) {
    throw conflict("Site changed. Refresh before publishing.");
  }
}
async function activate(
  env: Bindings,
  { record, inventory }: { record: Destination; inventory: Asset[] },
  { site, version, userId }: Build,
): Promise<void> {
  await transaction(env.DB, async (client) => {
    const active = await client.query(
      "UPDATE sites SET active_version=$1, updated_at=$2 WHERE id=$3 AND active_version IS NOT DISTINCT FROM $4::integer",
      [version.version, Date.now(), site.id, site.activeVersion],
    );
    if ((active.rowCount ?? 0) === 0) throw conflict("Site changed. Refresh before publishing.");
    await client.query("UPDATE versions SET draft_base=NULL WHERE id=$1", [version.id]);
    await client.query(
      `INSERT INTO published_sites(site_id,workspace_id,drive_id,platform_host) VALUES($1,$2,$3,$4)
         ON CONFLICT(site_id) DO UPDATE SET workspace_id=excluded.workspace_id,drive_id=excluded.drive_id,platform_host=excluded.platform_host
         WHERE published_sites.workspace_id<>excluded.workspace_id OR published_sites.drive_id<>excluded.drive_id OR published_sites.platform_host<>excluded.platform_host`,
      [site.id, record.workspace, record.drive, siteHost(env, site)],
    );
    await client.query(
      "INSERT INTO publish_audit(site_id,publisher,at,inventory) VALUES($1,$2,$3,$4)",
      [site.id, userId, Date.now(), JSON.stringify(inventory.map((f) => [f.path, f.hash]))],
    );
  });
}
// Only the authenticated activation handler calls this. Never accept prefixes from a client.
/** Publish the verified inventory and record the active version. */
export async function publishBuild(
  env: Bindings,

  build: Build,
): Promise<boolean> {
  const { site, version } = build;
  const bucket = env.PUBLISHED_SITES;
  if (!bucket || !env.ROUTES || site.accessLevel !== "public") return false;
  const db = createDb(env.DB);

  const { record, prefix } = await publicationTarget(env, build);
  const lock = crypto.randomUUID();
  const acquired = await env.DB.query(
    "INSERT INTO publish_locks(site_id,owner,started) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
    [site.id, lock, Date.now()],
  );
  if ((acquired.rowCount ?? 0) === 0) throw conflict("A publish is already in progress");
  try {
    // Recheck after taking the lock. A competing editor may have published while this request waited.
    const [live] = await db.select().from(sites).where(eq(sites.id, site.id));

    recheck(live, record, build);
    const inventory = await db.select().from(files).where(eq(files.versionId, version.id));

    await publishAssets(env, site, { bucket, prefix, inventory });
    await activate(env, { record, inventory }, build);
    return true;
  } finally {
    await env.DB.query("DELETE FROM publish_locks WHERE site_id=$1 AND owner=$2", [site.id, lock]);
  }
}
