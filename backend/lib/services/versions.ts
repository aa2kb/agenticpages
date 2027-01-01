import { and, desc, eq, sql } from "drizzle-orm";

import { files, versions } from "../../db/schema";
import type { Site, Version } from "../../db/schema";
import type { Db } from "../helpers/db";
import { conflict, notFound } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { detectDefaultPage } from "../helpers/paths";
import { requireRow } from "../helpers/require-row";

/** Load a numbered version belonging to the site. */
export async function getVersion(db: Db, siteId: string, version: number): Promise<Version> {
  const [row] = await db
    .select()
    .from(versions)
    .where(and(eq(versions.siteId, siteId), eq(versions.version, version)))
    .limit(1);
  if (!row) throw notFound(`Version ${version} doesn't exist`);
  return row;
}

/** Recomputes file count and total size from the file rows. */
export async function recalcTotals(db: Db, versionId: string): Promise<void> {
  await db.execute(sql`update versions set
    file_count = (select count(*) from files where version_id = ${versionId}),
    total_size = (select coalesce(sum(size), 0) from files where version_id = ${versionId})
    where id = ${versionId}`);
}

/** Creates the next numbered version. Unless `empty`, it starts with the files and default page of the newest version. */
export async function createVersion(
  db: Db,
  site: Site,
  createdBy: string,
  empty: boolean,
  baseVersion?: number,
): Promise<Version> {
  const [last] = await db
    .select()
    .from(versions)
    .where(eq(versions.siteId, site.id))
    .orderBy(desc(versions.version))
    .limit(1);
  const source = empty
    ? null
    : baseVersion === undefined
      ? last
      : await getVersion(db, site.id, baseVersion);
  const id = newId("vr");
  const [created] = await db
    .insert(versions)
    .values({
      id,
      siteId: site.id,
      version: (last?.version ?? -1) + 1,
      createdBy,
      defaultPage: source?.defaultPage ?? null,
      draftBase: source && source.version === site.activeVersion ? source.version : null,
    })
    .onConflictDoNothing()
    .returning();
  if (!created) throw conflict("Another edit just started. Try again.");
  if (source) {
    // Copy the file rows in one statement. The bytes in R2 are shared, never copied.
    await db.execute(sql`insert into files (id, version_id, path, hash, size, content_type, created_at, modified_at)
      select 'fl_' || replace(gen_random_uuid()::text, '-', ''), ${id}, path, hash, size, content_type, created_at, modified_at
      from files where version_id = ${source.id}`);
    await recalcTotals(db, id);
  }
  const [fresh] = await db.select().from(versions).where(eq(versions.id, id)).limit(1);
  return fresh ?? created;
}

/** Picks a default page (index.html, first html, pdf, ppt) when the version has none. An existing choice is kept. */
export async function ensureDefaultPage(db: Db, version: Version): Promise<Version> {
  if (version.defaultPage) return version;
  const rows = await db
    .select({ path: files.path })
    .from(files)
    .where(eq(files.versionId, version.id));
  const detected = detectDefaultPage(rows.map((r) => r.path));
  if (!detected) return version;
  const [updated] = await db
    .update(versions)
    .set({ defaultPage: detected })
    .where(eq(versions.id, version.id))
    .returning();
  return requireRow(updated);
}
