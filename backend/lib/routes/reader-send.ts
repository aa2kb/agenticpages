import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";

import { readerSendCode } from "../contracts/reader";
import { badRequest } from "../helpers/errors";
import { logFailure } from "../helpers/log-failure";
import { readTokenSecret } from "../helpers/read-token-secret";
import { challenge } from "../serve/measure";
import { atLeast, pageRole } from "../services/permissions";
import { sendReaderCode } from "../services/send-reader-code";
import type { AppEnv } from "../types";
import { liveSiteByLabel } from "./live-site-by-label";
import { sameOrigin } from "./reader-origin";

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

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
    const id = await sendReaderCode(c, email);
    const { label } = c.req.valid("json");
    if (label) {
      await linkBrowser(c, label, { email, id }).catch(logFailure("reader.link_browser"));
    }
    return c.json({ ok: true as const }, 200);
  });
}
