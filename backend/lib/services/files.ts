import { and, eq, inArray, sql } from "drizzle-orm";
import { unzipSync } from "fflate";

import { files, versions } from "../../db/schema";
import type { Version } from "../../db/schema";
import { rows as selectRows } from "../helpers/db";
import type { Db } from "../helpers/db";
import { HttpError, badRequest } from "../helpers/errors";
import { sha256Hex, signToken, verifyToken } from "../helpers/hash";
import { newId } from "../helpers/ids";
import { contentTypeFor } from "../helpers/mime";
import { isHiddenEntry, normalizePath } from "../helpers/paths";
import type { Bindings } from "../types";
import { blobKey } from "./sites";
import { ensureDefaultPage, recalcTotals } from "./versions";

export const MAX_FILES_PER_REQUEST = 100;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** Memory in a Worker is 128 MB, so one request carries at most this much. Bigger sites upload file by file. */
export const MAX_REQUEST_BYTES = 64 * 1024 * 1024;
export const MAX_FILES_PER_VERSION = 5000;
export const UPLOAD_URL_SECONDS = 3600;
/** Bound memory used by each parameterized insert. */
const ROWS_PER_INSERT = 12;
const HASHES_PER_QUERY = 90;

export type Incoming = { path: string; bytes: Uint8Array; contentType?: string };
export type StoredFile = { path: string; size: number; contentType: string; hash: string };

const tooLarge = (message: string, code: string) => new HttpError(413, code, message);

/** Content type from the file name; a client hint only fills in names we don't know. */
export function contentTypeOf(path: string, hint?: string | null): string {
  const known = contentTypeFor(path);
  if (known !== "application/octet-stream") return known;
  const h = hint?.split(";")[0]?.trim().toLowerCase();
  return h && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(h) ? h : known;
}

export function assertFileSize(path: string, size: number) {
  if (size > MAX_FILE_BYTES) {
    throw tooLarge(`${path} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`, "file_too_large");
  }
}

/** The files inside a zip. Hidden entries and `__MACOSX/` are skipped; a single top folder is removed. */
export function extractZip(zip: Uint8Array): { files: Incoming[]; skipped: string[] } {
  const skipped: string[] = [];
  const seen = new Set<string>();
  let count = 0;
  let total = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip, {
      filter: (info) => {
        if (info.attrs >>> 28 === 10) {
          throw badRequest("Archive links are not supported", "invalid_zip");
        }
        if (info.name.endsWith("/")) return false;
        const path = normalizePath(info.name).normalize("NFC");
        if (seen.has(path)) throw badRequest("Repeated archive entry", "invalid_zip");
        seen.add(path);
        if (isHiddenEntry(info.name)) {
          skipped.push(info.name);
          return false;
        }
        assertFileSize(info.name, info.originalSize);
        total += info.originalSize;
        if (++count > MAX_FILES_PER_REQUEST) {
          throw tooLarge(`A zip can hold up to ${MAX_FILES_PER_REQUEST} files`, "too_many_files");
        }
        if (total > MAX_REQUEST_BYTES) {
          throw tooLarge(
            `The zip unpacks to more than ${MAX_REQUEST_BYTES / 1024 / 1024} MB`,
            "upload_too_large",
          );
        }
        return true;
      },
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw badRequest("This zip file can't be read", "invalid_zip");
  }
  let list = Object.entries(entries).map(([name, bytes]) => ({ path: normalizePath(name), bytes }));
  const tops = new Set(list.map((f) => f.path.split("/")[0]));
  if (list.length > 0 && tops.size === 1 && list.every((f) => f.path.includes("/"))) {
    list = list.map((f) => ({ ...f, path: f.path.slice(f.path.indexOf("/") + 1) }));
  }
  return { files: list, skipped };
}

// Use the (version_id, path) index instead of fetching every file for each PUT.
// In binary order "dir/" through (but excluding) "dir0" covers exactly the descendants.
function singleFileGuard(versionId: string, path: string) {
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

async function checkSingleFile(db: Db, guard: ReturnType<typeof singleFileGuard>, path: string) {
  const [row] = await selectRows<{ problem: string | null }>(db, sql`select ${guard} as problem`);
  if (row?.problem === "path_conflict") {
    throw badRequest("A file and folder share a path in " + path, "path_conflict");
  }
  if (row?.problem === "too_many_files") {
    throw tooLarge(`A version can hold up to ${MAX_FILES_PER_VERSION} files`, "too_many_files");
  }
}

async function checkBatch(db: Db, versionId: string, incoming: Incoming[]) {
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

// Null means the bytes have not changed since creation (also the baseline for legacy rows).
const modifiedOnOverwrite = sql`case when files.hash = excluded.hash then files.modified_at
  else greatest(excluded.created_at, coalesce(files.modified_at, files.created_at)) end`;

/** Hashes and stores the bytes (skipping blobs the site already has), then writes the file rows. */
export async function saveFiles(
  env: Pick<Bindings, "SITES">,
  db: Db,
  site: { id: string },
  version: Version,
  incoming: Incoming[],
): Promise<{ version: Version; files: StoredFile[] }> {
  const guard = incoming.length === 1 ? singleFileGuard(version.id, incoming[0]!.path) : null;
  if (guard) await checkSingleFile(db, guard, incoming[0]!.path);
  else await checkBatch(db, version.id, incoming);
  const byPath = new Map<string, StoredFile>();
  for (const f of incoming) {
    assertFileSize(f.path, f.bytes.byteLength);
    const hash = await sha256Hex(f.bytes);
    const key = blobKey(site.id, hash);
    const contentType = contentTypeOf(f.path, f.contentType);
    if (!(await env.SITES.head(key))) {
      await env.SITES.put(key, f.bytes, { httpMetadata: { contentType } });
    }
    byPath.set(f.path, { path: f.path, size: f.bytes.byteLength, contentType, hash });
  }
  const stored = [...byPath.values()];
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM versions WHERE id=${version.id} FOR UPDATE`);
    if (guard) {
      // Another PUT can finish during the storage write. Check again atomically with the insert.
      const f = stored[0]!;
      const result =
        await tx.execute(sql`insert into files (id, version_id, path, hash, size, content_type, created_at)
        select ${newId("fl")}, ${version.id}, ${f.path}, ${f.hash}, ${f.size}, ${f.contentType}, ${Date.now()}
        where (${guard}) is null
        on conflict(version_id, path) do update set hash = excluded.hash, size = excluded.size, content_type = excluded.content_type, modified_at = ${modifiedOnOverwrite}`);
      if (!result.rowCount) {
        await checkSingleFile(tx, guard, f.path);
        throw new HttpError(409, "upload_conflict", "The file list changed. Retry this upload.");
      }
    } else {
      await checkBatch(tx, version.id, incoming);
      await upsertRows(tx, version.id, stored);
    }
    await recalcTotals(tx, version.id);
  });
  const fresh = await ensureDefaultPage(
    db,
    (await db.select().from(versions).where(eq(versions.id, version.id)).limit(1))[0]!,
  );
  return { version: fresh, files: stored };
}

export async function upsertRows(db: Db, versionId: string, rows: StoredFile[]): Promise<void> {
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    const chunk = rows.slice(i, i + ROWS_PER_INSERT);
    await db
      .insert(files)
      .values(
        chunk.map((r) => ({
          id: newId("fl"),
          versionId,
          path: r.path,
          hash: r.hash,
          size: r.size,
          contentType: r.contentType,
        })),
      )
      .onConflictDoUpdate({
        target: [files.versionId, files.path],
        set: {
          hash: sql`excluded.hash`,
          size: sql`excluded.size`,
          contentType: sql`excluded.content_type`,
          modifiedAt: modifiedOnOverwrite,
        },
      });
  }
}

/** For each hash, a file row of this site that already stores it (so its bytes are in R2). */
export async function knownBlobs(
  db: Db,
  siteId: string,
  hashes: string[],
): Promise<Map<string, { size: number; contentType: string }>> {
  const found = new Map<string, { size: number; contentType: string }>();
  const unique = [...new Set(hashes)];
  for (let i = 0; i < unique.length; i += HASHES_PER_QUERY) {
    const rows = await db
      .selectDistinctOn([files.hash], {
        hash: files.hash,
        size: files.size,
        contentType: files.contentType,
      })
      .from(files)
      .innerJoin(versions, eq(versions.id, files.versionId))
      .where(
        and(
          eq(versions.siteId, siteId),
          inArray(files.hash, unique.slice(i, i + HASHES_PER_QUERY)),
        ),
      )
      .orderBy(files.hash, files.id);
    for (const r of rows) found.set(r.hash, { size: r.size, contentType: r.contentType });
  }
  return found;
}

/** Deletes the bytes from R2 when no version of the site uses them any more. */
export async function collectBlob(
  env: Pick<Bindings, "SITES">,
  db: Db,
  siteId: string,
  hash: string,
): Promise<void> {
  const still = await knownBlobs(db, siteId, [hash]);
  if (!still.has(hash)) await env.SITES.delete(blobKey(siteId, hash));
}

type UploadClaim = { s: string; v: number; p: string; exp: number };

export const signUploadToken = (secret: string, siteId: string, version: number, path: string) =>
  signToken(secret, {
    s: siteId,
    v: version,
    p: path,
    exp: Date.now() + UPLOAD_URL_SECONDS * 1000,
  } satisfies UploadClaim);

/** True when the token was issued for exactly this site, version and path and has not expired. */
export async function uploadTokenAllows(
  secret: string,
  token: string,
  siteId: string,
  version: number,
  path: string,
): Promise<boolean> {
  const claim = await verifyToken<UploadClaim>(secret, token);
  return Boolean(claim) && claim.s === siteId && claim.v === version && claim.p === path;
}
