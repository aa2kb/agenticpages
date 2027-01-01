import { eq } from "drizzle-orm";
import type { PoolClient } from "pg";

import type { Site, Version } from "../../db/schema";
import { files } from "../../db/schema";
import type { Db } from "../helpers/db";
import { transaction } from "../helpers/db";
import { badRequest, conflict, HttpError, notFound } from "../helpers/errors";
import { isHiddenEntry, normalizePath } from "../helpers/paths";
import { requireRow } from "../helpers/require-row";
import type { Bindings } from "../types";
import { contentTypeOf, MAX_FILES_PER_VERSION } from "./files";

type Transfer = { action: "move" | "copy"; from: string; to: string };

function validatePath(path: string): void {
  if (normalizePath(path) !== path || isHiddenEntry(path)) {
    throw badRequest("Use a visible, site-relative path");
  }
}

type FileRow = { path: string; hash: string; type: string };
const changed = (): HttpError => conflict("Files or live version changed. Refresh before editing.");

function checkedPaths({ from, to }: Transfer): { folder: boolean; target: string } {
  const folder = from.endsWith("/");
  if (folder !== to.endsWith("/")) throw badRequest("End both folder paths with /");
  const target = folder ? to.slice(0, -1) : to;
  validatePath(folder ? from.slice(0, -1) : from);
  validatePath(target);
  if (from === to || (folder && to.startsWith(from))) {
    throw badRequest("Choose a different destination outside the source");
  }

  return { folder, target };
}
async function transferPlan(
  db: Db,
  draft: Version,
  transfer: Transfer,
): Promise<{ source: FileRow[]; rows: FileRow[]; copy: boolean; folder: boolean }> {
  const { action, from, to } = transfer;
  const { folder, target } = checkedPaths(transfer);
  const rows = await db
    .select({ path: files.path, hash: files.hash, type: files.contentType })
    .from(files)
    .where(eq(files.versionId, draft.id));
  const source = rows.filter((r) => (folder ? r.path.startsWith(from) : r.path === from));
  if (source.length === 0) throw notFound("Source does not exist in this version");
  for (const row of source) validatePath(to + row.path.slice(from.length));
  if (
    rows.some(
      ({ path }) =>
        path === target || path.startsWith(`${target}/`) || target.startsWith(`${path}/`),
    )
  ) {
    throw conflict("A file or folder already occupies the destination", "path_conflict");
  }
  const copy = action === "copy";
  if (copy && rows.length + source.length > MAX_FILES_PER_VERSION) {
    throw new HttpError(
      413,
      "too_many_files",
      `A version can hold up to ${MAX_FILES_PER_VERSION} files`,
    );
  }

  return { source, rows, copy, folder };
}
async function lockDraft(
  client: PoolClient,
  env: Bindings,
  { site, base, draft }: { site: Site; base: number; draft: Version },
): Promise<void> {
  const live = await client.query(
    "SELECT id FROM sites WHERE id=$1 AND active_version=$2 AND status='active' FOR UPDATE",
    [site.id, base],
  );
  if ((live.rowCount ?? 0) === 0) throw changed();
  const version = await client.query(
    "SELECT id FROM versions WHERE id=$1 AND site_id=$2 AND draft_base=$3 AND version<>$3 FOR UPDATE",
    [draft.id, site.id, base],
  );
  if ((version.rowCount ?? 0) === 0) throw changed();

  if (env.PUBLISHED_SITES && env.ROUTES) {
    const locks = await client.query("SELECT 1 FROM publish_locks WHERE site_id=$1", [site.id]);
    if ((locks.rowCount ?? 0) > 0) throw changed();
  }
}
async function checkHashes(client: PoolClient, draft: Version, rows: FileRow[]): Promise<void> {
  const current = await client.query<{ path: string; hash: string }>(
    "SELECT path,hash FROM files WHERE version_id=$1 FOR UPDATE",
    [draft.id],
  );
  const hashes = new Map(current.rows.map((r) => [r.path, r.hash]));
  if (hashes.size !== rows.length || rows.some((r) => hashes.get(r.path) !== r.hash)) {
    throw changed();
  }
}
/** Folders are literal path prefixes. No LIKE patterns, storage writes or implicit overwrites. */
export async function transferFiles(
  env: Bindings,
  db: Db,

  { site, draft, transfer }: { site: Site; draft: Version; transfer: Transfer },
): Promise<void> {
  const base = draft.draftBase;
  if (base == null || base !== site.activeVersion || draft.version === base) {
    throw conflict("Clone the current live version before transferring files");
  }

  const { from, to } = transfer;
  const { rows, source, copy, folder } = await transferPlan(db, draft, transfer);
  // The site lock serializes activation with a draft mutation. Uploads lock the same
  // version row. Re-read the validated names and hashes under those locks.
  await transaction(env.DB, async (client) => {
    await lockDraft(client, env, { site, base, draft });
    await checkHashes(client, draft, rows);
    const match = folder ? "starts_with(path, $2)" : "path=$2";
    const type = folder ? null : contentTypeOf(to, requireRow(source[0]).type);
    const result = copy
      ? await client.query(
          `INSERT INTO files(id,version_id,path,hash,size,content_type,created_at)
         SELECT 'fl_'||replace(gen_random_uuid()::text, '-', ''),version_id,$3||substr(path,length($2)+1),
           hash,size,coalesce($4,content_type),$5 FROM files WHERE version_id=$1 AND ${match}`,
          [draft.id, from, to, type, Date.now()],
        )
      : await client.query(
          `UPDATE files SET path=$3||substr(path,length($2)+1),content_type=coalesce($4,content_type)
         WHERE version_id=$1 AND ${match}`,
          [draft.id, from, to, type],
        );
    if (result.rowCount !== source.length) throw changed();
    await client.query(
      `UPDATE versions SET default_page=CASE
         WHEN $2::boolean AND ${folder ? "starts_with(default_page,$3)" : "default_page=$3"}
           THEN $4||substr(default_page,length($3)+1)
         WHEN $2 AND $3='index.html' AND NOT EXISTS (SELECT 1 FROM files WHERE version_id=$1 AND path=versions.default_page)
           THEN $4 ELSE default_page END,
       file_count=(SELECT count(*) FROM files WHERE version_id=$1),
       total_size=(SELECT coalesce(sum(size),0) FROM files WHERE version_id=$1)
       WHERE id=$1`,
      [draft.id, !copy, from, to],
    );
  });
}
