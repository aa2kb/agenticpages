import { desc, eq } from "drizzle-orm";

import { readerCodes } from "../../db/schema";
import type { Db } from "../helpers/db";
import { timingSafeEqual } from "../helpers/hash";
import { countCodeTry } from "./count-code-try";
import { invalidCode } from "./invalid-code";
import { codeHash } from "./reader-code-hash";

/** Use up the newest code sent to this address, or refuse it. Returns the code’s id. */
export async function acceptReaderCode(db: Db, email: string, code: string): Promise<string> {
  const [row] = await db
    .select()
    .from(readerCodes)
    .where(eq(readerCodes.email, email))
    .orderBy(desc(readerCodes.createdAt))
    .limit(1);

  if (!row || row.expiresAt.getTime() < Date.now()) throw invalidCode();
  await countCodeTry(db, readerCodes, row.id);
  if (!timingSafeEqual(await codeHash(email, code), row.codeHash)) throw invalidCode();
  const [used] = await db
    .delete(readerCodes)
    .where(eq(readerCodes.id, row.id))
    .returning({ id: readerCodes.id });
  if (!used) throw invalidCode();

  return row.id;
}
