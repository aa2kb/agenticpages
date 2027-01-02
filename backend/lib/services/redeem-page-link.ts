import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { setCookie } from "hono/cookie";

import { pageInvites, readers } from "../../db/schema";
import type { Db } from "../helpers/db";
import { randomSecret } from "../helpers/ids";
import { logFailure } from "../helpers/log-failure";
import { maskEmail } from "../helpers/mask-email";
import { requireRow } from "../helpers/require-row";
import type { AppEnv } from "../types";
import { acceptReaderCode } from "./accept-reader-code";
import { invalidInvitation } from "./invalid-invitation";
import { prefix } from "./invitation-cookie";
import { recordLink } from "./invite-activity";
import { pageSessionDigest } from "./page-session-digest";
import { requireInvitation } from "./require-invitation";
import { viewerUrl } from "./siteviews";
import { unusedLink } from "./unused-link";

const DAY_SECONDS = 86_400;
const SESSION_SECONDS = 30 * DAY_SECONDS;

type Attempt = { token: string; code?: string | undefined; signedIn: string | null };

/** Spend the link and start its page session in one step, so that two requests can't both open it. */
async function claimLink(
  db: Db,
  { email, tokenHash }: { email: string; tokenHash: string },
  now: Date,
): Promise<string> {
  const session = randomSecret();
  await db.insert(readers).values({ email, verifiedAt: now }).onConflictDoNothing();
  const [reader] = await db.select().from(readers).where(eq(readers.email, email));
  const [claimed] = await db
    .update(pageInvites)
    .set({
      usedAt: now,
      sessionHash: await pageSessionDigest(session),
      sessionExpiresAt: new Date(now.getTime() + SESSION_SECONDS * 1000),
      readerEpoch: requireRow(reader).epoch,
    })
    .where(unusedLink(tokenHash))
    .returning({ id: pageInvites.shareId });
  if (!claimed) throw invalidInvitation();
  return session;
}

/**
 * Open the page for the invited person. The link alone proves nothing, because it can be forwarded: the browser is
 * signed in with the invited email, or sends the code we emailed there. Otherwise returns that address, masked.
 */
export async function redeemPageLink(
  c: Context<AppEnv>,
  { token, code, signedIn }: Attempt,
): Promise<{ viewerUrl: string } | { codeGoesTo: string }> {
  const db = c.get("db");
  const invitation = await requireInvitation(c, { token, signedIn });
  const { email, site, tokenHash, workspace } = invitation;
  c.header("cache-control", "private, no-store");
  if (!signedIn) {
    if (!code) return { codeGoesTo: maskEmail(email) };
    await acceptReaderCode(db, email, code);
  }
  const now = new Date();
  const session = await claimLink(db, invitation, now);
  await recordLink(c, tokenHash, now.getTime()).catch(logFailure("page_invite.record_used"));
  if (!signedIn) {
    setCookie(c, prefix(c) + site.id, session, {
      path: "/",
      secure: c.env.APP_URL.startsWith("https:"),
      httpOnly: true,
      sameSite: "Lax",
      maxAge: SESSION_SECONDS,
    });
  }
  return { viewerUrl: viewerUrl(c.env, site, workspace) };
}
