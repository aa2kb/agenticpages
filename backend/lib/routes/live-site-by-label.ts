import { and, eq, isNull } from "drizzle-orm";

import { sites } from "../../db/schema";
import type { Site } from "../../db/schema";
import type { Db } from "../helpers/db";

/** A page by its name, if it is live (not deleted, suspended or archived). */
export async function liveSiteByLabel(db: Db, label: string): Promise<Site | null> {
  const [site] = await db
    .select()
    .from(sites)
    .where(
      and(
        eq(sites.subdomain, label.toLowerCase()),
        eq(sites.status, "active"),
        isNull(sites.archivedAt),
      ),
    )
    .limit(1);
  return site ?? null;
}
