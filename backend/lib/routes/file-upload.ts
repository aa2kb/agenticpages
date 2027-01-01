import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

import { upload } from "../contracts/file-upload";
import { HttpError, badRequest } from "../helpers/errors";
import { normalizePath, isHiddenEntry } from "../helpers/paths";
import {
  MAX_FILES_PER_REQUEST,
  MAX_REQUEST_BYTES,
  assertFileSize,
  extractZip,
  saveFiles,
} from "../services/files";
import type { Incoming } from "../services/files";
import { requireSiteAccess } from "../services/sites";
import { versionView } from "../services/siteviews";
import { getVersion } from "../services/versions";
import type { AppEnv } from "../types";
import { fileView } from "./file-view";
import { versionNumber } from "./version-number";

async function parseMultipart(c: Context<AppEnv>): Promise<File[]> {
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

  return parts;
}
async function readUploadParts(
  parts: File[],
): Promise<{ incoming: Incoming[]; skipped: string[] }> {
  const incoming: Incoming[] = [];
  const skipped: string[] = [];
  const first = parts[0];

  if (!first) throw badRequest("Add at least one `files` part", "no_files");

  if (parts.length === 1 && /\.zip$/i.test(first.name)) {
    assertFileSize(first.name, first.size);

    const { files: entries, skipped: ignored } = extractZip(
      new Uint8Array(await first.arrayBuffer()),
    );
    return { incoming: entries, skipped: ignored };
  }
  if (parts.length > MAX_FILES_PER_REQUEST) {
    throw new HttpError(
      413,
      "too_many_files",
      `One request takes up to ${MAX_FILES_PER_REQUEST} files`,
    );
  }
  let total = 0;
  for (const part of parts) {
    const path = normalizePath(part.name);
    if (isHiddenEntry(path)) {
      skipped.push(path);
      continue;
    }
    assertFileSize(path, part.size);
    total += part.size;
    if (total > MAX_REQUEST_BYTES) {
      throw new HttpError(
        413,
        "upload_too_large",
        `One request carries up to ${MAX_REQUEST_BYTES / 1024 / 1024} MB`,
      );
    }
    incoming.push({
      path,
      bytes: new Uint8Array(await part.arrayBuffer()),
      contentType: part.type,
    });
  }

  return { incoming, skipped };
}
/** Register multipart file and archive uploads. */
export function registerFileUpload(api: OpenAPIHono<AppEnv>): void {
  // Multipart upload. The body is parsed by hand (zip and file limits), the route is documented from `upload`.
  api.openAPIRegistry.registerPath(upload);
  api.post("/api/sites/:id/versions/:version/upload", async (c) => {
    const site = await requireSiteAccess(c, c.req.param("id"));
    const db = c.get("db");
    const versionRow = await getVersion(db, site.id, versionNumber(c.req.param("version")));
    const { incoming, skipped } = await readUploadParts(await parseMultipart(c));
    if (incoming.length === 0) {
      throw badRequest("Nothing to store: every file was hidden or empty", "no_files");
    }
    const saved = await saveFiles(c.env, db, { site, version: versionRow, incoming });
    return c.json(
      {
        version: versionView(saved.version, site.activeVersion),
        files: saved.files.map((file) => fileView(file)),
        skipped,
      },
      200,
    );
  });
}
