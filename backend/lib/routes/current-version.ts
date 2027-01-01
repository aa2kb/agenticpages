import { and, eq } from "drizzle-orm";

import { versions } from "../../db/schema";
import type { Site, Version } from "../../db/schema";
import type { Db } from "../helpers/db";

/** Find the active version of a site, including unpublished sites with no current version. */

export async function currentVersion(db: Db, site: Site): Promise<Version | null> {
  if (site.activeVersion === null) return null;
  const [versionRow] = await db
    .select()
    .from(versions)
    .where(and(eq(versions.siteId, site.id), eq(versions.version, site.activeVersion)))
    .limit(1);
  return versionRow ?? null;
}
