import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Context } from "hono";

import { files, sites, versions } from "../../db/schema";
import { HttpError, badRequest, notFound, unauthorized } from "../helpers/errors";
import { sha256Hex } from "../helpers/hash";
import { defineOp, ErrorBody, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { MAX_PATH_LENGTH, normalizePath, isHiddenEntry } from "../helpers/paths";
import { OptionalPageQuery, PageMetaSchema, pageOf } from "../helpers/schemas";
import {
  MAX_FILES_PER_REQUEST,
  MAX_FILES_PER_VERSION,
  MAX_FILE_BYTES,
  MAX_REQUEST_BYTES,
  assertFileSize,
  collectBlob,
  contentTypeOf,
  extractZip,
  knownBlobs,
  saveFiles,
  signUploadToken,
  upsertRows,
  uploadTokenAllows,
} from "../services/files";
import type { Incoming } from "../services/files";
import { blobKey, requireSiteAccess } from "../services/sites";
import { VersionSchema, versionView } from "../services/siteviews";
import { transferFiles } from "../services/transfer";
import { getVersion, ensureDefaultPage, recalcTotals } from "../services/versions";
import type { AppEnv } from "../types";

const siteParam = z.object({ id: idParam("id") });
const versionParam = siteParam.extend({
  version: z.coerce
    .number()
    .int()
    .min(0)
    .openapi({ param: { name: "version", in: "path" }, example: 1 }),
});
const filePathParam = versionParam.extend({
  path: z
    .string()
    .max(MAX_PATH_LENGTH)
    .openapi({
      param: { name: "path", in: "path" },
      example: "css/site.css",
      description: "File path inside the site. Slashes stay as they are.",
    }),
});

const FileSchema = z
  .object({
    path: z.string().openapi({ example: "index.html" }),
    size: z.number().int().openapi({ description: "Bytes" }),
    contentType: z.string().openapi({ example: "text/html" }),
    hash: z.string().length(64).openapi({
      description: "SHA-256 of the bytes, hex.",
      example: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    }),
  })
  .openapi("SiteFile");
const Sha256 = z
  .string()
  .length(64)
  .regex(/^[0-9a-f]{64}$/, "Must be 64 lower-case hex characters")
  .openapi({ example: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" });

const upload = defineOp({
  method: "post",
  path: "/api/sites/{id}/versions/{version}/upload",
  operationId: "uploadFiles",
  summary: "Upload files",
  description:
    `Multipart form with one \`files\` field per file; the file name is its path (use \`css/site.css\` to place it in a folder). ` +
    `A single \`.zip\` is unpacked: hidden entries are skipped and one shared top folder is removed. ` +
    `Limits: ${MAX_FILES_PER_REQUEST} files and ${MAX_FILE_BYTES / 1024 / 1024} MB per file, ${MAX_REQUEST_BYTES / 1024 / 1024} MB per request. ` +
    "Bigger sites are uploaded file by file (see `publish`). A file with an existing path replaces it.",
  tags: ["Files"],
  access: "user",
  cli: "files upload",
  cliExample: "agenticpages files upload st_a1b2c3d4e5f6g7h8 3 ./index.html ./site.zip",
  request: {
    params: versionParam,
    body: {
      required: true,
      content: {
        "multipart/form-data": {
          schema: z.object({
            files: z
              .array(z.string().openapi({ format: "binary" }))
              .max(MAX_FILES_PER_REQUEST)
              .openapi({ description: "One part per file." }),
          }),
        },
      },
    },
  },
  responses: {
    200: jsonResponse(
      z.object({
        version: VersionSchema,
        files: z.array(FileSchema),
        skipped: z
          .array(z.string())
          .openapi({ description: "Hidden zip entries that were not stored." }),
      }),
    ),
    413: jsonResponse(
      z.object({ error: z.object({ code: z.string(), message: z.string() }) }),
      "Too many files or too large",
    ),
  },
});

const presign = defineOp({
  method: "post",
  path: "/api/sites/{id}/versions/{version}/presign",
  operationId: "presignUploads",
  summary: "Get upload URLs",
  description:
    "One signed URL per file, valid for 1 hour for that exact version and path. PUT the raw bytes without cookies. If the console sends its session cookie, the same-origin write checks still apply.",
  tags: ["Files"],
  access: "user",
  cli: "publish",
  cliExample: "agenticpages publish ./dist --site st_a1b2c3d4e5f6g7h8 --activate",
  request: {
    params: versionParam,
    body: jsonBody(
      z.object({
        files: z
          .array(
            z.object({
              path: z.string().min(1).max(MAX_PATH_LENGTH).openapi({ example: "index.html" }),
              contentType: z.string().max(255).optional(),
            }),
          )
          .min(1)
          .max(MAX_FILES_PER_REQUEST),
      }),
    ),
  },
  responses: {
    200: jsonResponse(
      z.object({
        urls: z.array(
          z.object({
            path: z.string(),
            url: z.string().url(),
            method: z.literal("PUT"),
            expiresAt: z.string().datetime(),
          }),
        ),
      }),
    ),
    503: jsonResponse(
      z.object({ error: z.object({ code: z.string(), message: z.string() }) }),
      "Signing isn't configured",
    ),
  },
});

const putFile = defineOp({
  method: "put",
  path: "/api/sites/{id}/versions/{version}/files/{path}",
  operationId: "putFile",
  summary: "Upload one file",
  description:
    `Send the raw bytes as the body (up to ${MAX_FILE_BYTES / 1024 / 1024} MB). Authenticate with an API key or with the \`token\` query parameter from \`presign\`. ` +
    "Send `x-content-sha256` to have the server check the bytes it received. Browser requests with a console session cookie require the console origin and `x-ap-csrf: 1`, even on a signed link. Independent paths may upload in parallel. Repeating the same PUT replaces only that path.",
  tags: ["Files"],
  access: "public",
  cli: "publish",
  cliExample: "agenticpages publish ./dist --site st_a1b2c3d4e5f6g7h8",
  request: {
    params: filePathParam,
    query: z.object({
      token: z
        .string()
        .max(2048)
        .optional()
        .openapi({ description: "Signed upload token. Not needed with an API key." }),
    }),
    headers: z.object({
      "x-content-sha256": Sha256.optional(),
      "x-ap-csrf": z
        .literal("1")
        .optional()
        .openapi({ description: "Required for console session writes." }),
    }),
    body: {
      required: true,
      content: { "application/octet-stream": { schema: z.string().openapi({ format: "binary" }) } },
    },
  },
  responses: {
    200: jsonResponse(z.object({ file: FileSchema, version: VersionSchema })),
    401: jsonResponse(ErrorBody, "No valid upload link, key or session"),
    403: jsonResponse(ErrorBody, "Missing console write proof or insufficient permissions"),
    409: jsonResponse(ErrorBody, "File list changed during upload"),
  },
});

const manifest = defineOp({
  method: "post",
  path: "/api/sites/{id}/versions/{version}/manifest",
  operationId: "diffManifest",
  summary: "Find out which files still need uploading",
  description:
    "Send every file of the new site as `{path, sha256, size}`. Files whose bytes the site already stores are added to the version right away (nothing to upload). " +
    "The rest come back in `missing`; upload those with `presign` and `PUT`.",
  tags: ["Files"],
  access: "user",
  cli: "publish",
  cliExample: "agenticpages publish ./dist --site st_a1b2c3d4e5f6g7h8 --activate",
  request: {
    params: versionParam,
    body: jsonBody(
      z.object({
        files: z
          .array(
            z.object({
              path: z.string().min(1).max(MAX_PATH_LENGTH),
              sha256: Sha256,
              size: z.number().int().min(0).max(MAX_FILE_BYTES),
            }),
          )
          .max(MAX_FILES_PER_VERSION),
      }),
    ),
  },
  responses: {
    200: jsonResponse(
      z.object({
        registered: z.array(z.string()),
        missing: z.array(z.object({ path: z.string(), sha256: Sha256, size: z.number().int() })),
        version: VersionSchema,
      }),
    ),
  },
});

const listFiles = defineOp({
  method: "get",
  path: "/api/sites/{id}/versions/{version}/files",
  operationId: "listFiles",
  summary: "List the files of a version",
  tags: ["Files"],
  access: "user",
  cli: "files list",
  cliExample: "agenticpages files list st_a1b2c3d4e5f6g7h8 3",
  request: { params: versionParam, query: OptionalPageQuery },
  responses: {
    200: jsonResponse(
      z.object({
        version: VersionSchema,
        files: z.array(
          FileSchema.extend({
            createdAt: z.string().datetime().openapi({
              description:
                "Created here in UTC. Clones and moves preserve this time. Older files use their recorded row creation time.",
            }),
            modifiedAt: z.string().datetime().openapi({
              description:
                "Last content change in UTC, falling back to createdAt when no change was recorded.",
            }),
          }),
        ),
        page: PageMetaSchema,
      }),
    ),
  },
});

const previewFile = defineOp({
  method: "get",
  path: "/api/sites/{id}/versions/{version}/files/preview",
  operationId: "previewFile",
  summary: "Read a versioned file for preview",
  description:
    "Editors and managers only. Fetch the bytes with credentials. Use the file list for type information. Never execute this data on the app origin.",
  tags: ["Files"],
  access: "user",
  cli: "files preview",
  cliExample: "agenticpages files preview my-portfolio 3 assets/style.css --output style.css",
  request: {
    params: versionParam,
    query: z.object({
      path: z.string().min(1).max(MAX_PATH_LENGTH).openapi({ example: "assets/style.css" }),
    }),
  },
  responses: {
    200: {
      description: "File bytes, attachment only",
      content: {
        "application/octet-stream": { schema: z.string().openapi({ format: "binary" }) },
      },
    },
  },
});

const transfer = defineOp({
  method: "post",
  path: "/api/sites/{id}/versions/{version}/files/transfer",
  operationId: "transferFiles",
  summary: "Copy or move a file or folder in a cloned draft",
  description:
    "Requires edit access. Clone the live version with baseVersion first. Provide full relative paths, ending both in / for folders. Moves preserve dates and follow the default page. Copies start with new dates. No overwrites or merges. Activate separately with expectedActive.",
  tags: ["Files"],
  access: "user",
  cli: "files transfer",
  cliExample: "agenticpages files transfer my-portfolio 3 move docs/ archive/docs/",
  request: {
    params: versionParam,
    body: jsonBody(
      z
        .object({
          action: z.enum(["copy", "move"]),
          from: z.string().min(1).max(MAX_PATH_LENGTH).openapi({ example: "docs/" }),
          to: z.string().min(1).max(MAX_PATH_LENGTH).openapi({ example: "archive/docs/" }),
        })
        .strict(),
    ),
  },
  responses: {
    200: jsonResponse(z.object({ version: VersionSchema })),
    409: jsonResponse(ErrorBody, "Destination occupied or draft unavailable"),
    413: jsonResponse(ErrorBody, "Too many files"),
  },
});

const deleteFile = defineOp({
  method: "delete",
  path: "/api/sites/{id}/versions/{version}/files",
  operationId: "deleteFile",
  summary: "Delete a file from a version",
  description: "If it was the default page, the default page is chosen again from what is left.",
  tags: ["Files"],
  access: "user",
  cli: "files delete",
  cliExample: "agenticpages files delete st_a1b2c3d4e5f6g7h8 3 old/page.html",
  request: {
    params: versionParam,
    body: jsonBody(
      z.object({
        path: z.string().min(1).max(MAX_PATH_LENGTH).openapi({ example: "old/page.html" }),
      }),
    ),
  },
  responses: { 200: jsonResponse(z.object({ ok: z.literal(true), version: VersionSchema })) },
});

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

const versionNumber = (raw: string | undefined) => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw notFound("Version doesn't exist");
  return n;
};

/** Reads a request body with a hard size limit. */
async function readBody(req: Request, limit: number, code: string): Promise<Uint8Array> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > limit) {
    throw new HttpError(
      413,
      code,
      `The upload is larger than ${Math.floor(limit / 1024 / 1024)} MB`,
    );
  }
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.byteLength > limit) {
    throw new HttpError(
      413,
      code,
      `The upload is larger than ${Math.floor(limit / 1024 / 1024)} MB`,
    );
  }
  return bytes;
}

export function registerFiles(api: OpenAPIHono<AppEnv>) {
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
        const token = await signUploadToken(secret, site.id, version, path);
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
      const secret = c.env.TOKEN_ENCRYPTION_KEY;
      if (!token || !secret || !(await uploadTokenAllows(secret, token, siteId, version, path))) {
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
    const bytes = await readBody(c.req.raw, MAX_FILE_BYTES, "file_too_large");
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
