import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import type { Context } from "hono";

import { sites } from "../../db/schema";
import { putFile } from "../contracts/file-manifest";
import { badRequest, notFound, unauthorized } from "../helpers/errors";
import { sha256Hex } from "../helpers/hash";
import { normalizePath, isHiddenEntry } from "../helpers/paths";
import { readBodyBytes } from "../helpers/read-body-bytes";
import { requireRow } from "../helpers/require-row";
import { MAX_FILE_BYTES, saveFiles } from "../services/files";
import { requireSiteAccess } from "../services/sites";
import { versionView } from "../services/siteviews";
import { uploadTokenAllows } from "../services/upload-token-allows";
import { getVersion } from "../services/versions";
import type { Variables, AppEnv } from "../types";
import { fileView } from "./file-view";
import { versionNumber } from "./version-number";

/** The path after `/files/` in the request URL, decoded and checked. */
function pathFromUrl(c: Context<AppEnv>, siteId: string): string {
  const prefix = new RegExp(`^/api/sites/${siteId}/versions/\\d+/files/`);
  const raw = new URL(c.req.url).pathname.replace(prefix, "");
  try {
    return normalizePath(
      raw
        .split("/")
        .map((part) => decodeURIComponent(part))
        .join("/"),
    );
  } catch (error) {
    if (error instanceof URIError) throw badRequest("File path isn't valid");
    throw error;
  }
}

/** Register a single file upload with session, API key or signed link authorization. */
export function registerSingleUpload(api: OpenAPIHono<AppEnv>): void {
  // Upload one file. Auth is an API key/session or the signed `token` that `presign` returned.
  api.openAPIRegistry.registerPath(putFile);
  api.put("/api/sites/:id/versions/:version/files/*", async (c) => {
    const siteId = c.req.param("id");
    const version = versionNumber(c.req.param("version"));
    const path = pathFromUrl(c, siteId);
    const token = c.req.query("token");
    const db = c.get("db");
    let site;
    const requestVariables: Partial<Variables> = c.var;
    if (requestVariables.user) {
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
    const versionRow = await getVersion(db, site.id, version);
    if (isHiddenEntry(path)) {
      throw badRequest("Hidden files (names starting with a dot) can't be uploaded");
    }
    const bytes = await readBodyBytes(c.req.raw, MAX_FILE_BYTES, "file_too_large");
    const expected = c.req.header("x-content-sha256")?.toLowerCase();
    if (expected && expected !== (await sha256Hex(bytes))) {
      throw badRequest("The bytes received don't match x-content-sha256", "hash_mismatch");
    }
    const saved = await saveFiles(c.env, db, {
      site,
      version: versionRow,
      incoming: [{ path, bytes, contentType: c.req.header("content-type") ?? undefined }],
    });
    return c.json(
      {
        file: fileView(requireRow(saved.files[0])),
        version: versionView(saved.version, site.activeVersion),
      },
      200,
    );
  });
}
