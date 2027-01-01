import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, sql } from "drizzle-orm";

import { files, versions } from "../../db/schema";
import { previewFile, transfer, deleteFile } from "../contracts/file-actions";
import { listFiles } from "../contracts/file-manifest";
import { notFound } from "../helpers/errors";
import { normalizePath, isHiddenEntry } from "../helpers/paths";
import { requireRow } from "../helpers/require-row";
import { pageOf } from "../helpers/schemas";
import { collectBlob } from "../services/files";
import { blobKey, requireSiteAccess } from "../services/sites";
import { versionView } from "../services/siteviews";
import { transferFiles } from "../services/transfer";
import { getVersion, ensureDefaultPage, recalcTotals } from "../services/versions";
import type { AppEnv } from "../types";
import { fileView } from "./file-view";

function registerListFiles(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listFiles, async (c) => {
    const { id, version } = c.req.valid("param");
    const site = await requireSiteAccess(c, id);
    const versionRow = await getVersion(c.get("db"), site.id, version);
    const rows = await c
      .get("db")
      .select()
      .from(files)
      .where(eq(files.versionId, versionRow.id))
      .orderBy(asc(files.path));
    const { items, page } = pageOf(rows, c.req.valid("query"));
    return c.json(
      {
        version: versionView(versionRow, site.activeVersion),
        files: items.map((row) => ({
          ...fileView(row),
          createdAt: row.createdAt.toISOString(),
          modifiedAt: (row.modifiedAt ?? row.createdAt).toISOString(),
        })),
        page,
      },
      200,
    );
  });
}

function registerPreviewFile(api: OpenAPIHono<AppEnv>): void {
  api.openapi(previewFile, async (c) => {
    const { id, version } = c.req.valid("param");
    const site = await requireSiteAccess(c, id, "edit");
    const path = normalizePath(c.req.valid("query").path);
    if (isHiddenEntry(path)) throw notFound("No such file");
    const [file] = await c
      .get("db")
      .select({ hash: files.hash })
      .from(versions)
      .innerJoin(files, eq(files.versionId, versions.id))
      .where(and(eq(versions.siteId, site.id), eq(versions.version, version), eq(files.path, path)))
      .limit(1);
    if (!file) throw notFound("No such file");
    const object = await c.env.SITES.get(blobKey(site.id, file.hash));
    if (!object) throw notFound("No such file");
    // Never trust the uploaded MIME type or serve active content inline on the API origin.
    return c.body(object.body, 200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment",
      "Content-Security-Policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    });
  });
}

function registerTransferFiles(api: OpenAPIHono<AppEnv>): void {
  api.openapi(transfer, async (c) => {
    const { id, version } = c.req.valid("param");
    const site = await requireSiteAccess(c, id);
    const db = c.get("db");
    const draft = await getVersion(db, site.id, version);
    await transferFiles(c.env, db, { site, draft, transfer: c.req.valid("json") });
    return c.json(
      { version: versionView(await getVersion(db, site.id, version), site.activeVersion) },
      200,
    );
  });
}

function registerDeleteFile(api: OpenAPIHono<AppEnv>): void {
  api.openapi(deleteFile, async (c) => {
    const { id, version } = c.req.valid("param");
    const site = await requireSiteAccess(c, id);
    const db = c.get("db");
    const versionRow = await getVersion(db, site.id, version);
    const path = normalizePath(c.req.valid("json").path);
    const row = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM versions WHERE id=${versionRow.id} FOR UPDATE`);
      const [deleted] = await tx
        .delete(files)
        .where(and(eq(files.versionId, versionRow.id), eq(files.path, path)))
        .returning();
      if (!deleted) throw notFound(`${path} isn't in version ${version}`);
      await recalcTotals(tx, versionRow.id);
      await tx
        .update(versions)
        .set({ defaultPage: null })
        .where(and(eq(versions.id, versionRow.id), eq(versions.defaultPage, path)));
      return deleted;
    });
    await collectBlob(c.env, db, { siteId: site.id, hash: row.hash });
    const [fresh] = await db.select().from(versions).where(eq(versions.id, versionRow.id)).limit(1);
    const done = await ensureDefaultPage(db, requireRow(fresh));
    return c.json({ ok: true as const, version: versionView(done, site.activeVersion) }, 200);
  });
}

/** Register file reads, previews, transfers and deletion. */
export function registerFileActions(api: OpenAPIHono<AppEnv>): void {
  registerListFiles(api);
  registerPreviewFile(api);
  registerTransferFiles(api);
  registerDeleteFile(api);
}
