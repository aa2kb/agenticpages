import { and, desc, eq, lt, sql } from "drizzle-orm";

import { readerCodes } from "../../db/schema";
import type { Db } from "../helpers/db";
import { HttpError, badRequest } from "../helpers/errors";
import { timingSafeEqual } from "../helpers/hash";
import { codeHash } from "./reader-code-hash";

const MAX_ATTEMPTS = 5;
const bad = (): HttpError => badRequest("That code is wrong or has expired", "invalid_code");

/** Use up the newest code sent to this address, or refuse it. Returns the code’s id. */
export async function acceptReaderCode(db: Db, email: string, code: string): Promise<string> {
  const [row] = await db
    .select()
    .from(readerCodes)
    .where(eq(readerCodes.email, email))
    .orderBy(desc(readerCodes.createdAt))
    .limit(1);

  if (!row || row.expiresAt.getTime() < Date.now()) throw bad();
  const [tried] = await db
    .update(readerCodes)
    .set({ attempts: sql`${readerCodes.attempts} + 1` })
    .where(and(eq(readerCodes.id, row.id), lt(readerCodes.attempts, MAX_ATTEMPTS)))
    .returning({ attempts: readerCodes.attempts });
  if (!tried) {
    throw new HttpError(429, "too_many_attempts", "Too many wrong codes. Ask for a new code");
  }
  if (!timingSafeEqual(await codeHash(email, code), row.codeHash)) throw bad();
  const [used] = await db
    .delete(readerCodes)
    .where(eq(readerCodes.id, row.id))
    .returning({ id: readerCodes.id });
  if (!used) throw bad();

  return row.id;
}
