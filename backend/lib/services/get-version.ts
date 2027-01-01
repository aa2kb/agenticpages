import { and, eq } from "drizzle-orm";

import { versions } from "../../db/schema";
import type { Version } from "../../db/schema";
import type { Db } from "../helpers/db";
import { notFound } from "../helpers/errors";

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
