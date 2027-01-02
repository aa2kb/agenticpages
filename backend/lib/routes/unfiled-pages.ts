import type { SQL } from "drizzle-orm";
import { and, eq, isNull } from "drizzle-orm";

import { sites } from "../../db/schema";

/**
 * The person's own pages without a stored folder. They stand in that person's Personal Drive, and only the
 * person sees them there, so lists and counts of anybody else's drive leave them out.
 */
export function unfiledPages(userId: string): SQL | undefined {
  return and(isNull(sites.folderId), eq(sites.ownerId, userId));
}
