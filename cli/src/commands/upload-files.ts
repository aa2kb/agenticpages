import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";

import { MAX_FILE_BYTES, walk } from "../files";
import { bytes, table } from "../output";
import { readExistingFile } from "../read-existing-file";
import type { Result } from "../replies/check";
import { contentReplies } from "../replies/content";
import { CliError, UsageError } from "../types";
import type { Ctx } from "../types";
import { batchUploads } from "./batch-uploads";
import { intArg } from "./integer-argument";
import { plural } from "./plural";
import { sid } from "./site-id";

type Version = Result<typeof contentReplies.versionDetail>["version"];
type Upload = { name: string; abs: string; size: number };

async function collectUploads(
  ctx: Ctx,
  paths: string[],
  prefix: string | undefined,
): Promise<Upload[]> {
  const out: Upload[] = [];
  for (const path of paths) {
    const abs = resolve(ctx.io.cwd, path);
    const info = await readExistingFile(abs, path);
    if (info.isDirectory()) {
      const { files } = await walk(abs);
      for (const file of files) {
        out.push({
          name: ctx.bool("keep-folders") ? `${basename(abs)}/${file.path}` : file.path,
          abs: file.abs,
          size: file.size,
        });
      }
    } else out.push({ name: basename(abs), abs, size: info.size });
  }
  const seen = new Set<string>();
  for (const upload of out) {
    if (prefix) upload.name = `${prefix.replaceAll(/^\/+|\/+$/g, "")}/${upload.name}`;
    if (seen.has(upload.name)) {
      throw new UsageError(
        `Two files would be stored as ${upload.name}`,
        "Pass folders, or use --prefix, to keep paths apart.",
      );
    }
    seen.add(upload.name);
    if (upload.size > MAX_FILE_BYTES) {
      throw new CliError(`${upload.name} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`, {
        code: "file_too_large",
        status: 413,
      });
    }
  }
  if (out.length === 0) throw new UsageError("There are no files to upload");
  return out;
}

/** Collect files and send batches in order, then print the stored paths. */
export async function uploadFiles(ctx: Ctx): Promise<void> {
  const id = await sid(ctx);
  const version = intArg(ctx, "version");
  const uploads = await collectUploads(ctx, ctx.rest("paths"), ctx.str("prefix"));
  const stored: { path: string; size: number; contentType: string; hash: string }[] = [];
  const skipped: string[] = [];
  let last: Version | null = null;
  for (const batch of batchUploads(uploads)) {
    const form = new FormData();
    for (const upload of batch) {
      form.append("files", new Blob([await readFile(upload.abs)]), upload.name);
    }
    const res = await ctx.api.request("POST", `/api/sites/${id}/versions/${version}/upload`, {
      check: contentReplies.upload,
      body: form,
    });
    stored.push(...res.files);
    skipped.push(...res.skipped);
    last = res.version;
  }
  ctx.out.data(
    { version: last, files: stored, skipped },
    () =>
      [
        `Stored ${plural(stored.length, "file")} in version ${version}${skipped.length > 0 ? ` (${skipped.length} hidden skipped)` : ""}.`,
        table(
          ["PATH", "SIZE", "TYPE"],
          stored.map((f) => [f.path, bytes(f.size), f.contentType]),
          ctx.out.style,
        ),
      ].join("\n"),
    () => stored.map((f) => f.path).join("\n"),
  );
}
