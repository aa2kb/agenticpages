import { eq, lt } from "drizzle-orm";
import type { Context } from "hono";

import { readerCodes } from "../../db/schema";
import { newId } from "../helpers/ids";
import { randomCode } from "../helpers/random-code";
import { clientIp, limitRequest, limits } from "../helpers/ratelimit";
import type { AppEnv } from "../types";
import { sendEmail } from "./email";
import { codeHash } from "./reader-code-hash";

const CODE_MINUTES = 10;
const MINUTE = 60_000;

/** Email a new 6-digit code, within the limits per browser address and per email. Returns the code’s id. */
export async function sendReaderCode(c: Context<AppEnv>, email: string): Promise<string> {
  const db = c.get("db");
  await limitRequest(c, `reader:ip:${clientIp(c)}`, limits.readerIp);
  await limitRequest(c, `reader:email:${email}`, limits.readerEmail);
  const code = randomCode();
  await db.delete(readerCodes).where(eq(readerCodes.email, email));
  await db.delete(readerCodes).where(lt(readerCodes.expiresAt, new Date()));
  const id = newId("rc");
  await db.insert(readerCodes).values({
    id,
    email,
    codeHash: await codeHash(email, code),
    expiresAt: new Date(Date.now() + CODE_MINUTES * MINUTE),
  });
  await sendEmail(c.env, db, {
    to: email,
    subject: `Your AgenticPages code: ${code}`,
    text: `Your code to open shared pages and comment is ${code}.\n\nIt works for ${CODE_MINUTES} minutes. If you didn't ask for it, ignore this email.`,
  });
  return id;
}
