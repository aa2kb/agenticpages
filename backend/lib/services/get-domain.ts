import { eq } from "drizzle-orm";

import type { Domain } from "../../db/schema";
import { domains } from "../../db/schema";
import type { Db } from "../helpers/db";

/** Find a domain by its stable identifier. */

export async function getDomain(db: Db, id: string): Promise<Domain | undefined> {
  const [row] = await db.select().from(domains).where(eq(domains.id, id)).limit(1);
  return row;
}
