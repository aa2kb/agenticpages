import { sql } from "drizzle-orm";

import { users } from "../../db/schema";
import type { User } from "../../db/schema";
import type { Db } from "../helpers/db";
import { values } from "./values";

/** Load account metadata once for each directory owner. */

export async function usersById(db: Db, ids: string[]): Promise<Map<string, User>> {
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return new Map<string, User>();
  const rows = await db
    .select()
    .from(users)
    .where(sql`${users.id} in ${values(uniq)}`);
  return new Map(rows.map((u) => [u.id, u]));
}
