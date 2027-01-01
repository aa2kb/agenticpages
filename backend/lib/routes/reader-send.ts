import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, lt } from "drizzle-orm";
import type { Context } from "hono";

import { readerCodes } from "../../db/schema";
import { readerSendCode } from "../contracts/reader";
import { badRequest } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { logFailure } from "../helpers/log-failure";
import { randomCode } from "../helpers/random-code";
import { limits, clientIp, limitRequest } from "../helpers/ratelimit";
import { readTokenSecret } from "../helpers/read-token-secret";
import { challenge } from "../serve/measure";
import { sendEmail } from "../services/email";
import { atLeast, pageRole } from "../services/permissions";
import type { AppEnv } from "../types";
import { liveSiteByLabel } from "./live-site-by-label";
import { codeHash } from "./reader-code-hash";
import { sameOrigin } from "./reader-origin";

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

const CODE_MINUTES = 10;

const MINUTE = 60_000;
async function linkBrowser(
  c: Context<AppEnv>,
  label: string,
  { email, id }: { email: string; id: string },
): Promise<void> {
  const db = c.get("db");
  const site = await liveSiteByLabel(db, label);
  if (site && atLeast(await pageRole(db, site, { email }), "view")) {
    await challenge(db, site, { req: c.req.raw, id });
  }
}
/** Register one-time code delivery and optional browser linking. */
export function registerReaderSend(api: OpenAPIHono<AppEnv>): void {
  api.openapi(readerSendCode, async (c) => {
    sameOrigin(c);
    const email = c.req.valid("json").email.toLowerCase();
    if (!EMAIL_RE.test(email)) throw badRequest("Enter a valid email address", "invalid_email");
    readTokenSecret(c.env);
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
    const { label } = c.req.valid("json");
    if (label) {
      await linkBrowser(c, label, { email, id }).catch(logFailure("reader.link_browser"));
    }
    return c.json({ ok: true as const }, 200);
  });
}
