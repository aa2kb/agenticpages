import { eq } from "drizzle-orm";
import { files, type Site, type Version } from "../../db/schema";
import type { Db } from "../helpers/db";
import { badRequest, conflict, HttpError, notFound } from "../helpers/errors";
import { isHiddenEntry, normalizePath } from "../helpers/paths";
import type { Bindings } from "../types";
import { contentTypeOf, MAX_FILES_PER_VERSION } from "./files";

type Transfer = { action: "move" | "copy"; from: string; to: string };

function validate(path: string) {
  if (normalizePath(path) !== path || isHiddenEntry(path)) throw badRequest("Use a visible, site-relative path");
}

/** Folders are literal path prefixes. No LIKE patterns, storage writes or implicit overwrites. */
export async function transferFiles(env: Bindings, db: Db, site: Site, draft: Version, { action, from, to }: Transfer) {
  const base = draft.draftBase;
  if (base == null || base !== site.activeVersion || draft.version === base) {
    throw conflict("Clone the current live version before transferring files");
  }
  const folder = from.endsWith("/");
  if (folder !== to.endsWith("/")) throw badRequest("End both folder paths with /");
  const target = folder ? to.slice(0, -1) : to;
  validate(folder ? from.slice(0, -1) : from);
  validate(target);
  if (from === to || (folder && to.startsWith(from))) throw badRequest("Choose a different destination outside the source");

  const rows = await db.select({ path: files.path, hash: files.hash, type: files.contentType })
    .from(files).where(eq(files.versionId, draft.id));
  const source = rows.filter(r => folder ? r.path.startsWith(from) : r.path === from);
  if (!source.length) throw notFound("Source does not exist in this version");
  for (const row of source) validate(to + row.path.slice(from.length));
  if (rows.some(({ path }) => path === target || path.startsWith(target + "/") || target.startsWith(path + "/"))) {
    throw conflict("A file or folder already occupies the destination", "path_conflict");
  }
  const copy = action === "copy";
  if (copy && rows.length + source.length > MAX_FILES_PER_VERSION) {
    throw new HttpError(413, "too_many_files", `A version can hold up to ${MAX_FILES_PER_VERSION} files`);
  }

  // D1 executes the batch in one transaction. -1 is a transaction-local claim, never a live version.
  // Repeat conflict, quota and live-base checks under the write lock before changing any paths.
  const d1 = env.DB;
  const match = folder ? "substr(path,1,length(?1))=?1" : "path=?1";
  const lockCheck = env.PUBLISHED_SITES && env.ROUTES ? "AND NOT EXISTS (SELECT 1 FROM publish_locks WHERE site_id=?4)" : "";
  const batch = [d1.prepare(`UPDATE versions SET draft_base=-1
    WHERE id=?2 AND draft_base=?3 AND site_id=?4 AND version<>?3
    AND EXISTS (SELECT 1 FROM sites WHERE id=?4 AND status='active' AND active_version=?3)
    ${lockCheck}
    AND (SELECT count(*) FROM files WHERE version_id=?2 AND ${match})=?5
    AND (SELECT count(*) FROM files WHERE version_id=?2)<=?6
    AND NOT EXISTS (SELECT 1 FROM files WHERE version_id=?2 AND
      (path=?7 OR substr(path,1,length(?7)+1)=?7||'/' OR substr(?7,1,length(path)+1)=path||'/'))`)
    .bind(from, draft.id, base, site.id, source.length, MAX_FILES_PER_VERSION - (copy ? source.length : 0), target)];

  // A concurrent rename or overwrite can leave the count unchanged. Verify the exact validated
  // paths and bytes in bounded chunks. Any mismatch releases the claim before the mutation.
  for (let i = 0; i < source.length; i += 200) {
    const chunk = source.slice(i, i + 200);
    batch.push(d1.prepare(`UPDATE versions SET draft_base=?1 WHERE id=?2 AND draft_base=-1
      AND (SELECT count(*) FROM json_each(?3) j CROSS JOIN files f
        ON f.version_id=?2 AND f.path=json_extract(j.value,'$[0]') AND f.hash=json_extract(j.value,'$[1]'))<>?4`)
      .bind(base, draft.id, JSON.stringify(chunk.map(r => [r.path, r.hash])), chunk.length));
  }
  const claimed = `version_id=?2 AND ${match} AND EXISTS (SELECT 1 FROM versions WHERE id=?2 AND draft_base=-1)`;
  const renamed = "?3||substr(path,length(?1)+1)";
  const type = folder ? null : contentTypeOf(to, source[0]!.type);
  batch.push(copy
    ? d1.prepare(`INSERT INTO files(id,version_id,path,hash,size,content_type,created_at)
        SELECT 'fl_'||lower(hex(randomblob(8))),version_id,${renamed},hash,size,coalesce(?4,content_type),?5
        FROM files WHERE ${claimed}`).bind(from, draft.id, to, type, Date.now())
    : d1.prepare(`UPDATE files SET path=${renamed},content_type=coalesce(?4,content_type)
        WHERE ${claimed}`).bind(from, draft.id, to, type));
  batch.push(d1.prepare(`UPDATE versions SET draft_base=?1,
      default_page=CASE WHEN ?2 AND ${folder ? "substr(default_page,1,length(?3))=?3" : "default_page=?3"}
        THEN ?4||substr(default_page,length(?3)+1)
        WHEN ?2 AND ?3='index.html' AND NOT EXISTS
          (SELECT 1 FROM files WHERE version_id=?5 AND path=versions.default_page)
        THEN ?4 ELSE default_page END,
      file_count=(SELECT count(*) FROM files WHERE version_id=?5),
      total_size=(SELECT coalesce(sum(size),0) FROM files WHERE version_id=?5)
      WHERE id=?5 AND draft_base=-1`).bind(base, copy ? 0 : 1, from, to, draft.id));
  const results = await d1.batch(batch);
  if (!results.at(-1)?.meta.changes) throw conflict("Files or live version changed. Refresh before editing.");
}
