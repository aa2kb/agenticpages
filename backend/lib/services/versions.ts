import { desc, eq, sql } from "drizzle-orm";

import { versions } from "../../db/schema";
import type { Site, Version } from "../../db/schema";
import type { Db } from "../helpers/db";
import { conflict } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { getVersion } from "./get-version";
import { recalcTotals } from "./recalc-totals";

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

export { getVersion } from "./get-version";
export { recalcTotals } from "./recalc-totals";
export { ensureDefaultPage } from "./ensure-default-page";
