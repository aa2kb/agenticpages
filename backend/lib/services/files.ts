import { unzipSync } from "fflate";
import { and, eq, inArray, sql } from "drizzle-orm";
import { files, versions, type Version } from "../../db/schema";
import type { Db } from "../helpers/db";
import { HttpError, badRequest } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { sha256Hex, signToken, verifyToken } from "../helpers/hash";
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
/** D1 allows 100 bound values per statement. */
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
  if (size > MAX_FILE_BYTES) throw tooLarge(`${path} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`, "file_too_large");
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
        if ((info.attrs >>> 28) === 10) throw badRequest("Archive links are not supported", "invalid_zip");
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
        if (++count > MAX_FILES_PER_REQUEST) throw tooLarge(`A zip can hold up to ${MAX_FILES_PER_REQUEST} files`, "too_many_files");
        if (total > MAX_REQUEST_BYTES) throw tooLarge(`The zip unpacks to more than ${MAX_REQUEST_BYTES / 1024 / 1024} MB`, "upload_too_large");
        return true;
      },
    });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw badRequest("This zip file can't be read", "invalid_zip");
  }
  let list = Object.entries(entries).map(([name, bytes]) => ({ path: normalizePath(name), bytes }));
  const tops = new Set(list.map((f) => f.path.split("/")[0]));
  if (list.length && tops.size === 1 && list.every((f) => f.path.includes("/"))) {
    list = list.map((f) => ({ ...f, path: f.path.slice(f.path.indexOf("/") + 1) }));
  }
  return { files: list, skipped };
}

/** Hashes and stores the bytes (skipping blobs the site already has), then writes the file rows. */
export async function saveFiles(
  env: Pick<Bindings, "SITES">,
  db: Db,
  site: { id: string },
  version: Version,
  incoming: Incoming[],
): Promise<{ version: Version; files: StoredFile[] }> {
  const existing = await db.select({ path: files.path }).from(files).where(eq(files.versionId, version.id));
  const paths = new Set(existing.map(f => f.path));
  const additions = new Set(incoming.map(f => f.path));
  if (additions.size !== incoming.length) throw badRequest("A file was selected twice", "duplicate_path");
  for (const path of additions) paths.add(path);
  for (const path of paths) {
    for (let i = path.indexOf("/"); i >= 0; i = path.indexOf("/", i + 1)) {
      const parent = path.slice(0, i);
      if (paths.has(parent) && (additions.has(path) || additions.has(parent))) {
        throw badRequest("A file and folder share this path: " + parent, "path_conflict");
      }
    }
  }
  if (paths.size > MAX_FILES_PER_VERSION) {
    throw tooLarge(`A version can hold up to ${MAX_FILES_PER_VERSION} files`, "too_many_files");
  }
  const byPath = new Map<string, StoredFile>();
  for (const f of incoming) {
    assertFileSize(f.path, f.bytes.byteLength);
    const hash = await sha256Hex(f.bytes);
    const key = blobKey(site.id, hash);
    const contentType = contentTypeOf(f.path, f.contentType);
    if (!(await env.SITES.head(key))) await env.SITES.put(key, f.bytes, { httpMetadata: { contentType } });
    byPath.set(f.path, { path: f.path, size: f.bytes.byteLength, contentType, hash });
  }
  const stored = [...byPath.values()];
  await upsertRows(db, version.id, stored);
  await recalcTotals(db, version.id);
  const fresh = await ensureDefaultPage(db, (await db.select().from(versions).where(eq(versions.id, version.id)).limit(1))[0]!);
  return { version: fresh, files: stored };
}

export async function upsertRows(db: Db, versionId: string, rows: StoredFile[]): Promise<void> {
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    const chunk = rows.slice(i, i + ROWS_PER_INSERT);
    await db
      .insert(files)
      .values(chunk.map((r) => ({ id: newId("fl"), versionId, path: r.path, hash: r.hash, size: r.size, contentType: r.contentType })))
      .onConflictDoUpdate({
        target: [files.versionId, files.path],
        set: { hash: sql`excluded.hash`, size: sql`excluded.size`, contentType: sql`excluded.content_type` },
      });
  }
}

/** For each hash, a file row of this site that already stores it (so its bytes are in R2). */
export async function knownBlobs(db: Db, siteId: string, hashes: string[]): Promise<Map<string, { size: number; contentType: string }>> {
  const found = new Map<string, { size: number; contentType: string }>();
  const unique = [...new Set(hashes)];
  for (let i = 0; i < unique.length; i += HASHES_PER_QUERY) {
    const rows = await db
      .select({ hash: files.hash, size: files.size, contentType: files.contentType })
      .from(files)
      .innerJoin(versions, eq(versions.id, files.versionId))
      .where(and(eq(versions.siteId, siteId), inArray(files.hash, unique.slice(i, i + HASHES_PER_QUERY))))
      .groupBy(files.hash);
    for (const r of rows) found.set(r.hash, { size: r.size, contentType: r.contentType });
  }
  return found;
}

/** Deletes the bytes from R2 when no version of the site uses them any more. */
export async function collectBlob(env: Pick<Bindings, "SITES">, db: Db, siteId: string, hash: string): Promise<void> {
  const still = await knownBlobs(db, siteId, [hash]);
  if (!still.has(hash)) await env.SITES.delete(blobKey(siteId, hash));
}

type UploadClaim = { s: string; v: number; p: string; exp: number };

export const signUploadToken = (secret: string, siteId: string, version: number, path: string) =>
  signToken(secret, { s: siteId, v: version, p: path, exp: Date.now() + UPLOAD_URL_SECONDS * 1000 } satisfies UploadClaim);

/** True when the token was issued for exactly this site, version and path and has not expired. */
export async function uploadTokenAllows(secret: string, token: string, siteId: string, version: number, path: string): Promise<boolean> {
  const claim = await verifyToken<UploadClaim>(secret, token);
  return !!claim && claim.s === siteId && claim.v === version && claim.p === path;
}
