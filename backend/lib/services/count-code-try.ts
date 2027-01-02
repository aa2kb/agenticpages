import { and, eq, lt, sql } from "drizzle-orm";

import type { gateCodes, readerCodes } from "../../db/schema";
import type { Db } from "../helpers/db";
import { HttpError } from "../helpers/errors";
import { invalidCode } from "./invalid-code";

const MAX_ATTEMPTS = 5;

/**
 * Count a try for this code, or refuse it. Call it before comparing the code: the count is one statement, so parallel
 * guesses can't beat the limit.
 */
export async function countCodeTry(
  db: Db,
  codes: typeof readerCodes | typeof gateCodes,
  id: string,
): Promise<void> {
  const [tried] = await db
    .update(codes)
    .set({ attempts: sql`${codes.attempts} + 1` })
    .where(and(eq(codes.id, id), lt(codes.attempts, MAX_ATTEMPTS)))
    .returning({ id: codes.id });
  if (tried) return;
  // Nothing was counted: the tries are used up, or another request has used or replaced the code.
  const [left] = await db.select({ id: codes.id }).from(codes).where(eq(codes.id, id));
  if (!left) throw invalidCode();
  throw new HttpError(429, "too_many_attempts", "Too many wrong codes. Ask for a new code");
}
