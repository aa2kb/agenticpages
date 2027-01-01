import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import { files, sites, versions } from "../../db/schema";
import { previewFile, transfer, deleteFile } from "../contracts/file-actions";
import { putFile, manifest, listFiles } from "../contracts/file-manifest";
import { upload, presign } from "../contracts/file-upload";
import { HttpError, badRequest, notFound, unauthorized } from "../helpers/errors";
import { sha256Hex } from "../helpers/hash";
import { normalizePath, isHiddenEntry } from "../helpers/paths";
import { readBodyBytes } from "../helpers/read-body-bytes";
import { pageOf } from "../helpers/schemas";
import {
  MAX_FILES_PER_REQUEST,
  MAX_FILE_BYTES,
  MAX_REQUEST_BYTES,
  assertFileSize,
  collectBlob,
  contentTypeOf,
  extractZip,
  knownBlobs,
  saveFiles,
  upsertRows,
} from "../services/files";
import type { Incoming } from "../services/files";
import { signUploadToken } from "../services/sign-upload-token";
import { blobKey, requireSiteAccess } from "../services/sites";
import { versionView } from "../services/siteviews";
import { transferFiles } from "../services/transfer";
import { uploadTokenAllows } from "../services/upload-token-allows";
import { getVersion, ensureDefaultPage, recalcTotals } from "../services/versions";
import type { AppEnv } from "../types";

const view = (f: { path: string; size: number; contentType: string; hash: string }) => ({
  path: f.path,
  size: f.size,
  contentType: f.contentType,
  hash: f.hash,
});

/** The path after `/files/` in the request URL, decoded and checked. */
function pathFromUrl(c: Context<AppEnv>, siteId: string): string {
  const prefix = new RegExp(`^/api/sites/${siteId}/versions/\\d+/files/`);
  const raw = new URL(c.req.url).pathname.replace(prefix, "");
  try {
    return normalizePath(raw.split("/").map(decodeURIComponent).join("/"));
  } catch (error) {
    if (error instanceof URIError) throw badRequest("File path isn't valid");
    throw error;
  }
}

const versionNumber = (raw: string | undefined): number => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw notFound("Version doesn't exist");
  return n;
};

/** Register file reads, uploads, transfers and deletion. */
export function registerFiles(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listFiles, async (c) => {
    const { id, version } = c.req.valid("param");
    const site = await requireSiteAccess(c, id);
    const v = await getVersion(c.get("db"), site.id, version);
    const rows = await c
      .get("db")
      .select()
      .from(files)
      .where(eq(files.versionId, v.id))
      .orderBy(asc(files.path));
    const { items, page } = pageOf(rows, c.req.valid("query"));
    return c.json(
      {
        version: versionView(v, site.activeVersion),
        files: items.map((r) => ({
          ...view(r),
          createdAt: r.createdAt.toISOString(),
          modifiedAt: (r.modifiedAt ?? r.createdAt).toISOString(),
        })),
        page,
      },
      200,
    );
  });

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

  api.openapi(transfer, async (c) => {
    const { id, version } = c.req.valid("param");
    const site = await requireSiteAccess(c, id);
    const db = c.get("db");
    const draft = await getVersion(db, site.id, version);
    await transferFiles(c.env, db, site, draft, c.req.valid("json"));
    return c.json(
      { version: versionView(await getVersion(db, site.id, version), site.activeVersion) },
      200,
    );
  });

  api.openapi(deleteFile, async (c) => {
    const { id, version } = c.req.valid("param");
    const site = await requireSiteAccess(c, id);
    const db = c.get("db");
    const v = await getVersion(db, site.id, version);
    const path = normalizePath(c.req.valid("json").path);
    const row = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM versions WHERE id=${v.id} FOR UPDATE`);
      const [deleted] = await tx
        .delete(files)
        .where(and(eq(files.versionId, v.id), eq(files.path, path)))
        .returning();
      if (!deleted) throw notFound(`${path} isn't in version ${version}`);
      await recalcTotals(tx, v.id);
      await tx
        .update(versions)
        .set({ defaultPage: null })
        .where(and(eq(versions.id, v.id), eq(versions.defaultPage, path)));
      return deleted;
    });
    await collectBlob(c.env, db, site.id, row.hash);
    const [fresh] = await db.select().from(versions).where(eq(versions.id, v.id)).limit(1);
    const done = await ensureDefaultPage(db, fresh!);
    return c.json({ ok: true as const, version: versionView(done, site.activeVersion) }, 200);
  });

  api.openapi(presign, async (c) => {
    const { id, version } = c.req.valid("param");
    const site = await requireSiteAccess(c, id);
    await getVersion(c.get("db"), site.id, version);
    const secret = c.env.TOKEN_ENCRYPTION_KEY;
    if (!secret) {
      throw new HttpError(503, "not_configured", "Upload links aren't set up on this server");
    }
    const base = c.env.APP_URL.replace(/\/+$/, "");
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    const urls = await Promise.all(
      c.req.valid("json").files.map(async (f) => {
        const path = normalizePath(f.path);
        const token = await signUploadToken(secret, { path, siteId: site.id, version });
        const encoded = path.split("/").map(encodeURIComponent).join("/");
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

  api.openapi(manifest, async (c) => {
    const { id, version } = c.req.valid("param");
    const site = await requireSiteAccess(c, id);
    const db = c.get("db");
    const v = await getVersion(db, site.id, version);
    const entries = new Map<string, { path: string; sha256: string; size: number }>();
    for (const f of c.req.valid("json").files) {
      const path = normalizePath(f.path);
      entries.set(path, { path, sha256: f.sha256, size: f.size });
    }
    const known = await knownBlobs(
      db,
      site.id,
      [...entries.values()].map((e) => e.sha256),
    );
    const registered: { path: string; size: number; contentType: string; hash: string }[] = [];
    const missing: { path: string; sha256: string; size: number }[] = [];
    for (const e of entries.values()) {
      const k = known.get(e.sha256);
      if (k && k.size === e.size) {
        registered.push({
          path: e.path,
          size: e.size,
          contentType: contentTypeOf(e.path, k.contentType),
          hash: e.sha256,
        });
      } else missing.push(e);
    }
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM versions WHERE id=${v.id} FOR UPDATE`);
      await upsertRows(tx, v.id, registered);
      await recalcTotals(tx, v.id);
    });
    const [fresh] = await db.select().from(versions).where(eq(versions.id, v.id)).limit(1);
    const done = await ensureDefaultPage(db, fresh!);
    return c.json(
      {
        registered: registered.map((r) => r.path),
        missing,
        version: versionView(done, site.activeVersion),
      },
      200,
    );
  });

  // Multipart upload. The body is parsed by hand (zip and file limits), the route is documented from `upload`.
  api.openAPIRegistry.registerPath(upload);
  api.post("/api/sites/:id/versions/:version/upload", async (c) => {
    const site = await requireSiteAccess(c, c.req.param("id"));
    const db = c.get("db");
    const v = await getVersion(db, site.id, versionNumber(c.req.param("version")));
    const declared = Number(c.req.header("content-length") ?? 0);
    if (declared > MAX_REQUEST_BYTES + 1024 * 1024) {
      throw new HttpError(
        413,
        "upload_too_large",
        `One request carries up to ${MAX_REQUEST_BYTES / 1024 / 1024} MB`,
      );
    }
    if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) {
      throw badRequest("Send a multipart/form-data body with `files` parts");
    }
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      throw badRequest("The upload body can't be read");
    }
    const parts = form.getAll("files").filter((p): p is File => typeof p !== "string");
    if (parts.length === 0) throw badRequest("Add at least one `files` part", "no_files");
    let incoming: Incoming[] = [];
    let skipped: string[] = [];
    const first = parts[0]!;
    if (parts.length === 1 && /\.zip$/i.test(first.name)) {
      assertFileSize(first.name, first.size);
      ({ files: incoming, skipped } = extractZip(new Uint8Array(await first.arrayBuffer())));
    } else {
      if (parts.length > MAX_FILES_PER_REQUEST) {
        throw new HttpError(
          413,
          "too_many_files",
          `One request takes up to ${MAX_FILES_PER_REQUEST} files`,
        );
      }
      let total = 0;
      for (const p of parts) {
        const path = normalizePath(p.name);
        if (isHiddenEntry(path)) {
          skipped.push(path);
          continue;
        }
        assertFileSize(path, p.size);
        total += p.size;
        if (total > MAX_REQUEST_BYTES) {
          throw new HttpError(
            413,
            "upload_too_large",
            `One request carries up to ${MAX_REQUEST_BYTES / 1024 / 1024} MB`,
          );
        }
        incoming.push({ path, bytes: new Uint8Array(await p.arrayBuffer()), contentType: p.type });
      }
    }
    if (incoming.length === 0) {
      throw badRequest("Nothing to store: every file was hidden or empty", "no_files");
    }
    const saved = await saveFiles(c.env, db, site, v, incoming);
    return c.json(
      {
        version: versionView(saved.version, site.activeVersion),
        files: saved.files.map(view),
        skipped,
      },
      200,
    );
  });

  // Upload one file. Auth is an API key/session or the signed `token` that `presign` returned.
  api.openAPIRegistry.registerPath(putFile);
  api.put("/api/sites/:id/versions/:version/files/*", async (c) => {
    const siteId = c.req.param("id");
    const version = versionNumber(c.req.param("version"));
    const path = pathFromUrl(c, siteId);
    const token = c.req.query("token");
    const db = c.get("db");
    let site;
    if (c.get("user")) {
      site = await requireSiteAccess(c, siteId);
    } else {
      const target = { path, siteId, version };
      if (!(await uploadTokenAllows(c.env.TOKEN_ENCRYPTION_KEY, token, target))) {
        throw unauthorized("Send an API key or a valid upload link");
      }
      [site] = await db
        .select()
        .from(sites)
        .where(and(eq(sites.id, siteId), eq(sites.status, "active")))
        .limit(1);
      if (!site) throw notFound("No such site");
    }
    const v = await getVersion(db, site.id, version);
    if (isHiddenEntry(path)) {
      throw badRequest("Hidden files (names starting with a dot) can't be uploaded");
    }
    const bytes = await readBodyBytes(c.req.raw, MAX_FILE_BYTES, "file_too_large");
    const expected = c.req.header("x-content-sha256")?.toLowerCase();
    if (expected && expected !== (await sha256Hex(bytes))) {
      throw badRequest("The bytes received don't match x-content-sha256", "hash_mismatch");
    }
    const saved = await saveFiles(c.env, db, site, v, [
      { path, bytes, contentType: c.req.header("content-type") ?? undefined },
    ]);
    return c.json(
      { file: view(saved.files[0]!), version: versionView(saved.version, site.activeVersion) },
      200,
    );
  });
}
