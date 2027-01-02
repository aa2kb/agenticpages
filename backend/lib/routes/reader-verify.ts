import type { OpenAPIHono } from "@hono/zod-openapi";
import { setCookie } from "hono/cookie";

import { readers } from "../../db/schema";
import { readerVerify } from "../contracts/reader";
import { badRequest } from "../helpers/errors";
import { signToken } from "../helpers/hash";
import { logFailure } from "../helpers/log-failure";
import type { z } from "../helpers/openapi";
import { limits, clientIp, limitRequest } from "../helpers/ratelimit";
import { readTokenSecret } from "../helpers/read-token-secret";
import { requireRow } from "../helpers/require-row";
import type { readerClaims } from "../helpers/token-claims";
import { verified } from "../serve/measure";
import { acceptReaderCode } from "../services/accept-reader-code";
import type { AppEnv } from "../types";
import { readerCookieName } from "./reader-cookie";
import { sameOrigin } from "./reader-origin";

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

const READER_DAYS = 30;

const DAY_SECONDS = 86_400;
const DAY_MS = DAY_SECONDS * 1000;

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
