import { sql } from "drizzle-orm";

import type { Db } from "../helpers/db";

// Serialise first sign-in, first delivery and deletion even before a local row
// exists. The lock ends with this transaction, never with a pooled session.
/** Serialize identity changes for this Clerk subject. */
export async function lockSubject(tx: Db, id: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`);
}
