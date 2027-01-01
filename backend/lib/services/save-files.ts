import type { SQL } from "drizzle-orm";
import { eq, sql } from "drizzle-orm";

import type { Version } from "../../db/schema";
import { files, versions } from "../../db/schema";
import type { Db } from "../helpers/db";
import { rows as selectRows } from "../helpers/db";
import { HttpError, badRequest } from "../helpers/errors";
import { sha256Hex } from "../helpers/hash";
import { newId } from "../helpers/ids";
import { requireRow } from "../helpers/require-row";
import type { Bindings } from "../types";
import { assertFileSize } from "./assert-file-size";
import { contentTypeOf } from "./content-type-of";
import { blobKey } from "./sites";
import { MAX_FILES_PER_VERSION, tooLarge } from "./upload-limits";
import type { Incoming, StoredFile } from "./upload-limits";
import { modifiedOnOverwrite, upsertRows } from "./upsert-rows";
import { ensureDefaultPage, recalcTotals } from "./versions";

// Use the (version_id, path) index instead of fetching every file for each PUT.
// In binary order "dir/" through (but excluding) "dir0" covers exactly the descendants.
function singleFileGuard(versionId: string, path: string): SQL {
  const parents: string[] = [];
  for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) {
    parents.push(path.slice(0, i));
  }
  const parentConflict =
    parents.length > 0
      ? sql`exists (select 1 from files where version_id = ${versionId} and path in ${parents})`
      : sql`false`;
  return sql`case
    when ${parentConflict} or exists (select 1 from files where version_id = ${versionId}
      and path >= ${`${path}/`} and path < ${`${path}0`}) then 'path_conflict'
    when not exists (select 1 from files where version_id = ${versionId} and path = ${path})
      and (select count(*) from files where version_id = ${versionId}) >= ${MAX_FILES_PER_VERSION} then 'too_many_files'
    else null end`;
}

async function checkSingleFile(
  db: Db,
  guard: ReturnType<typeof singleFileGuard>,
  path: string,
): Promise<void> {
  const [row] = await selectRows<{ problem: string | null }>(db, sql`select ${guard} as problem`);
  if (row?.problem === "path_conflict") {
    throw badRequest(`A file and folder share a path in ${path}`, "path_conflict");
  }
  if (row?.problem === "too_many_files") {
    throw tooLarge(`A version can hold up to ${MAX_FILES_PER_VERSION} files`, "too_many_files");
  }
}

async function checkBatch(db: Db, versionId: string, incoming: Incoming[]): Promise<void> {
  const existing = await db
    .select({ path: files.path })
    .from(files)
    .where(eq(files.versionId, versionId));
  const paths = new Set(existing.map((f) => f.path));
  const additions = new Set(incoming.map((f) => f.path));
  if (additions.size !== incoming.length) {
    throw badRequest("A file was selected twice", "duplicate_path");
  }
  for (const path of additions) paths.add(path);
  for (const path of paths) {
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) {
      const parent = path.slice(0, i);
      if (paths.has(parent) && (additions.has(path) || additions.has(parent))) {
        throw badRequest(`A file and folder share this path: ${parent}`, "path_conflict");
      }
    }
  }
  if (paths.size > MAX_FILES_PER_VERSION) {
    throw tooLarge(`A version can hold up to ${MAX_FILES_PER_VERSION} files`, "too_many_files");
  }
}

/** Hashes and stores the bytes (skipping blobs the site already has), then writes the file rows. */
export async function saveFiles(
  env: Pick<Bindings, "SITES">,
  db: Db,

  { site, version, incoming }: { site: { id: string }; version: Version; incoming: Incoming[] },
): Promise<{ version: Version; files: StoredFile[] }> {
  const guard =
    incoming.length === 1 ? singleFileGuard(version.id, requireRow(incoming[0]).path) : null;
  if (guard) await checkSingleFile(db, guard, requireRow(incoming[0]).path);
  else await checkBatch(db, version.id, incoming);
  const byPath = new Map<string, StoredFile>();
  for (const file of incoming) {
    assertFileSize(file.path, file.bytes.byteLength);
    const hash = await sha256Hex(file.bytes);
    const key = blobKey(site.id, hash);
    const contentType = contentTypeOf(file.path, file.contentType);
    if (!(await env.SITES.head(key))) {
      await env.SITES.put(key, file.bytes, { httpMetadata: { contentType } });
    }
    byPath.set(file.path, { path: file.path, size: file.bytes.byteLength, contentType, hash });
  }
  const stored = [...byPath.values()];
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM versions WHERE id=${version.id} FOR UPDATE`);
    if (guard) {
      // Another PUT can finish during the storage write. Check again atomically with the insert.
      const file = requireRow(stored[0]);
      const result =
        await tx.execute(sql`insert into files (id, version_id, path, hash, size, content_type, created_at)
        select ${newId("fl")}, ${version.id}, ${file.path}, ${file.hash}, ${file.size}, ${file.contentType}, ${Date.now()}
        where (${guard}) is null
        on conflict(version_id, path) do update set hash = excluded.hash, size = excluded.size, content_type = excluded.content_type, modified_at = ${modifiedOnOverwrite}`);
      if ((result.rowCount ?? 0) === 0) {
        await checkSingleFile(tx, guard, file.path);
        throw new HttpError(409, "upload_conflict", "The file list changed. Retry this upload.");
      }
    } else {
      await checkBatch(tx, version.id, incoming);
      await upsertRows(tx, version.id, stored);
    }
    await recalcTotals(tx, version.id);
  });

  const [updated] = await db.select().from(versions).where(eq(versions.id, version.id)).limit(1);
  const fresh = await ensureDefaultPage(db, requireRow(updated));
  return { version: fresh, files: stored };
}
