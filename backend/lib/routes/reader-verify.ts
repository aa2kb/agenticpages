import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { setCookie } from "hono/cookie";

import { readerCodes, readers } from "../../db/schema";
import { readerVerify } from "../contracts/reader";
import type { Db } from "../helpers/db";
import { HttpError, badRequest } from "../helpers/errors";
import { signToken, timingSafeEqual } from "../helpers/hash";
import { logFailure } from "../helpers/log-failure";
import type { z } from "../helpers/openapi";
import { limits, clientIp, limitRequest } from "../helpers/ratelimit";
import { readTokenSecret } from "../helpers/read-token-secret";
import { requireRow } from "../helpers/require-row";
import type { readerClaims } from "../helpers/token-claims";
import { verified } from "../serve/measure";
import type { AppEnv } from "../types";
import { codeHash } from "./reader-code-hash";
import { readerCookieName } from "./reader-cookie";
import { sameOrigin } from "./reader-origin";

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

const READER_DAYS = 30;

const MAX_ATTEMPTS = 5;

const DAY_SECONDS = 86_400;
const DAY_MS = DAY_SECONDS * 1000;
const bad = (): HttpError => badRequest("That code is wrong or has expired", "invalid_code");

async function acceptReaderCode(db: Db, email: string, code: string): Promise<string> {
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
/** Register reader verification and create a secure reader cookie. */
export function registerReaderVerify(api: OpenAPIHono<AppEnv>): void {
  api.openapi(readerVerify, async (c) => {
    sameOrigin(c);
    const body = c.req.valid("json");
    const email = body.email.toLowerCase();
    if (!EMAIL_RE.test(email) || !/^\d{6}$/.test(body.code)) {
      throw badRequest("Enter your email and the 6-digit code", "invalid_request");
    }
    const secret = readTokenSecret(c.env);
    const db = c.get("db");
    await limitRequest(c, `reader:verify:${clientIp(c)}`, limits.readerVerify);
    const challengeId = await acceptReaderCode(db, email, body.code);
    await verified(db, c.req.raw, { id: challengeId, email }).catch(
      logFailure("reader.record_verified"),
    );
    const name = body.name?.trim() ? body.name.trim() : null;
    const [readerResult] = await db
      .insert(readers)
      .values({ email, name, verifiedAt: new Date() })
      .onConflictDoUpdate({
        target: readers.email,
        set: { verifiedAt: new Date(), ...(name ? { name } : {}) },
      })
      .returning();
    const reader = requireRow(readerResult);
    const token = await signToken(secret, {
      t: "reader",
      challenge: challengeId,
      em: email,
      ep: reader.epoch,
      exp: Date.now() + READER_DAYS * DAY_MS,
    } satisfies z.infer<typeof readerClaims>);
    setCookie(c, readerCookieName(c.env.APP_URL), token, {
      httpOnly: true,
      secure: c.env.APP_URL.startsWith("https:"),
      sameSite: "Lax",
      path: "/",
      maxAge: READER_DAYS * DAY_SECONDS,
    });
    return c.json({ me: { kind: "reader" as const, email, name: reader.name } }, 200);
  });
}
