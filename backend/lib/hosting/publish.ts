import { and, eq } from "drizzle-orm";

import { files, folders, sites, versions, workspaces } from "../../db/schema";
import type { Site, Version } from "../../db/schema";
import { transaction, createDb } from "../helpers/db";
import { badRequest, conflict } from "../helpers/errors";
import { sha256Hex } from "../helpers/hash";
import { contentTypeFor } from "../helpers/mime";
import { blobKey, siteHost } from "../services/sites";
import type { Bindings } from "../types";
import { prefixOf, validRoute, validPath } from "./router";
import type { Route } from "./router";

// Only the authenticated activation handler calls this. Never accept prefixes from a client.
/** Publish the verified inventory and record the active version. */
export async function publishBuild(
  env: Bindings,
  site: Site,
  version: Version,
  userId: string,
  expectedActive?: number,
): Promise<boolean> {
  const bucket = env.PUBLISHED_SITES;
  if (!bucket || !env.ROUTES || site.accessLevel !== "public") return false;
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
  const key = `${prefix}index.html`;
  const lock = crypto.randomUUID();
  const acquired = await env.DB.query(
    "INSERT INTO publish_locks(site_id,owner,started) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
    [site.id, lock, Date.now()],
  );
  if (!acquired.rowCount) throw conflict("A publish is already in progress");
  try {
    // Recheck after taking the lock. A competing editor may have published while this request waited.
    const [live] = await db.select().from(sites).where(eq(sites.id, site.id));
    if (
      !live ||
      live.status !== "active" ||
      live.archivedAt ||
      live.accessLevel !== "public" ||
      live.folderId !== record.drive ||
      live.workspaceId !== record.workspace ||
      live.subdomain !== site.subdomain ||
      live.sandbox ||
      live.bodyEnabled ||
      live.headEnabled ||
      (expectedActive !== undefined && live.activeVersion !== expectedActive)
    ) {
      throw conflict("Site changed. Refresh before publishing.");
    }
    const inventory = await db.select().from(files).where(eq(files.versionId, version.id));
    const entry = inventory.find((f) => f.path === "index.html");
    if (
      !entry ||
      inventory.length > 5000 ||
      inventory.reduce((n, f) => n + f.size, 0) > 256 * 1024 * 1024
    ) {
      throw badRequest("Use a root index.html and a build under 256 MB");
    }
    for (const f of inventory) {
      if (
        !validPath(prefix, f.path) ||
        f.size > 50 * 1024 * 1024 ||
        !/^[a-f0-9]{64}$/.test(f.hash) ||
        /(?:^|\/)(?:node_modules|__MACOSX|credentials|secrets?|id_rsa|package(?:-lock)?\.json)(?:[./]|$)|\.(?:pem|key|p12|env|zip|gz|tar|7z|map|sql|bak)$/i.test(
          f.path,
        )
      ) {
        throw badRequest("Invalid build file");
      }
      if (
        f !== entry &&
        (!/^assets\/.+[.-][a-zA-Z0-9_-]{6,}\.[a-z0-9]+$/i.test(f.path) || /\.html?$/i.test(f.path))
      ) {
        throw badRequest("Use content-hashed dependencies in assets/");
      }
    }
    async function readSource(f: (typeof inventory)[number]): Promise<ArrayBuffer> {
      const src = await env.SITES.get(blobKey(site.id, f.hash));
      if (!src || src.size !== f.size) throw badRequest("Incomplete upload");
      const body = await src.arrayBuffer();
      if ((await sha256Hex(body)) !== f.hash) throw badRequest("File checksum mismatch");
      if (
        /^(text\/|application\/(?:javascript|json))/.test(contentTypeFor(f.path)) &&
        /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|(?:api_key|secret_key|password)\s*[:=]\s*["'][^"']{8,}/i.test(
          new TextDecoder().decode(body),
        )
      ) {
        throw badRequest("Remove credentials before publishing");
      }
      return body;
    }
    // Validate the complete input before changing any public object. Re-read by digest
    // during publishing so a large build never needs to fit in memory as a whole.
    for (const f of inventory) await readSource(f);
    const before = await bucket.head(key);
    for (const f of [...inventory.filter((f) => f !== entry), entry]) {
      const dest = prefix + f.path;
      if (f !== entry) {
        const existing = await bucket.head(dest);
        if (existing) {
          if (existing.customMetadata?.digest !== f.hash) {
            throw conflict("Use a new asset filename for changed bytes");
          }
          continue;
        }
      }
      const body = await readSource(f);
      const saved = await bucket.put(dest, body, {
        onlyIf: f === entry && before ? { etagMatches: before.etag } : { etagDoesNotMatch: "*" },
        sha256: f.hash,
        customMetadata: f === entry ? { digest: f.hash } : { digest: f.hash, immutable: "1" },
        httpMetadata: { contentType: contentTypeFor(f.path) },
      });
      if (!saved) throw conflict("Conflicting publish");
    }
    await transaction(env.DB, async (client) => {
      const active = await client.query(
        "UPDATE sites SET active_version=$1 WHERE id=$2 AND active_version IS NOT DISTINCT FROM $3::integer",
        [version.version, site.id, site.activeVersion],
      );
      if (!active.rowCount) throw conflict("Site changed. Refresh before publishing.");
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
    return true;
  } finally {
    await env.DB.query("DELETE FROM publish_locks WHERE site_id=$1 AND owner=$2", [site.id, lock]);
  }
}
