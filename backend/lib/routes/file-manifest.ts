import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, sql } from "drizzle-orm";

import { versions } from "../../db/schema";
import { manifest } from "../contracts/file-manifest";
import { presign } from "../contracts/file-upload";
import { HttpError } from "../helpers/errors";
import { normalizePath } from "../helpers/paths";
import { requireRow } from "../helpers/require-row";
import { contentTypeOf, knownBlobs, upsertRows } from "../services/files";
import { signUploadToken } from "../services/sign-upload-token";
import { requireSiteAccess } from "../services/sites";
import { versionView } from "../services/siteviews";
import { getVersion, ensureDefaultPage, recalcTotals } from "../services/versions";
import type { AppEnv } from "../types";

const URL_LIFETIME_MS = 3_600_000;
function registerPresign(api: OpenAPIHono<AppEnv>): void {
  api.openapi(presign, async (c) => {
    const { id, version } = c.req.valid("param");
    const site = await requireSiteAccess(c, id);
    await getVersion(c.get("db"), site.id, version);
    const secret = c.env.TOKEN_ENCRYPTION_KEY;
    if (!secret) {
      throw new HttpError(503, "not_configured", "Upload links aren't set up on this server");
    }
    const base = c.env.APP_URL.replace(/\/+$/, "");
    const expiresAt = new Date(Date.now() + URL_LIFETIME_MS).toISOString();
    const urls = await Promise.all(
      c.req.valid("json").files.map(async (file) => {
        const path = normalizePath(file.path);
        const token = await signUploadToken(secret, { path, siteId: site.id, version });
        const encoded = path
          .split("/")
          .map((part) => encodeURIComponent(part))
          .join("/");
        return {
          path,
          url: `${base}/api/sites/${site.id}/versions/${version}/files/${encoded}?token=${token}`,
          method: "PUT" as const,
          expiresAt,
        };
      }),
    );
    return c.json({ urls }, 200);
  });
}

function registerManifest(api: OpenAPIHono<AppEnv>): void {
  api.openapi(manifest, async (c) => {
    const { id, version } = c.req.valid("param");
    const site = await requireSiteAccess(c, id);
    const db = c.get("db");
    const versionRow = await getVersion(db, site.id, version);
    const entries = new Map<string, { path: string; sha256: string; size: number }>();
    for (const file of c.req.valid("json").files) {
      const path = normalizePath(file.path);
      entries.set(path, { path, sha256: file.sha256, size: file.size });
    }
    const known = await knownBlobs(
      db,
      site.id,
      [...entries.values()].map((e) => e.sha256),
    );
    const registered: { path: string; size: number; contentType: string; hash: string }[] = [];
    const missing: { path: string; sha256: string; size: number }[] = [];
    for (const entry of entries.values()) {
      const knownFile = known.get(entry.sha256);
      if (knownFile && knownFile.size === entry.size) {
        registered.push({
          path: entry.path,
          size: entry.size,
          contentType: contentTypeOf(entry.path, knownFile.contentType),
          hash: entry.sha256,
        });
      } else missing.push(entry);
    }
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM versions WHERE id=${versionRow.id} FOR UPDATE`);
      await upsertRows(tx, versionRow.id, registered);
      await recalcTotals(tx, versionRow.id);
    });
    const [fresh] = await db.select().from(versions).where(eq(versions.id, versionRow.id)).limit(1);
    const done = await ensureDefaultPage(db, requireRow(fresh));
    return c.json(
      {
        registered: registered.map((r) => r.path),
        missing,
        version: versionView(done, site.activeVersion),
      },
      200,
    );
  });
}

/** Register upload link creation and version manifests. */
export function registerFileManifest(api: OpenAPIHono<AppEnv>): void {
  registerPresign(api);
  registerManifest(api);
}
