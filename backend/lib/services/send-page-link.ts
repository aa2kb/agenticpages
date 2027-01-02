import { eq } from "drizzle-orm";
import type { Context } from "hono";

import type { Site, siteShares } from "../../db/schema";
import { pageInvites } from "../../db/schema";
import { sha256Hex } from "../helpers/hash";
import { randomSecret } from "../helpers/ids";
import { logFailure } from "../helpers/log-failure";
import { limits, rateLimit } from "../helpers/ratelimit";
import { readFailureCode } from "../helpers/read-failure-code";
import { writeLog } from "../helpers/write-log";
import { escapeHtml } from "../serve/templates";
import type { AppEnv } from "../types";
import { describeInviteTracking } from "./describe-invite-tracking";
import { sendEmail } from "./email";
import { startMessage } from "./invite-activity";

const DAY = 86_400_000;

type Share = typeof siteShares.$inferSelect;

type Tracking = "off" | "basic" | "detailed";
type Delivery = {
  share: Share;
  link: URL;
  message: Awaited<ReturnType<typeof startMessage>> | null;
};
async function deliver(
  c: Context<AppEnv>,
  site: Site,
  { share, link, message }: Delivery,
): Promise<void> {
  const sender = c.get("user");
  const db = c.get("db");
  const notice = describeInviteTracking(message);
  const warning = `This personal link works once within 24 hours, and only together with a code we send to ${share.email}.`;
  const name = site.name.replaceAll(/[\r\n]/g, " ");

  await sendEmail(c.env, db, {
    to: share.email,
    subject: "A page was shared with you on AgenticPages",
    text: `${
      sender.email
    } shared a page with you on AgenticPages.\n\nOpen the page and sign in:\n${link.href}\n\n${
      warning
    }\n\nPage: ${name}${notice ? `\n\n${notice}` : ""}`,
    html: `<p>${escapeHtml(sender.email)} shared <strong>${escapeHtml(name)}</strong> with you on AgenticPages.</p>
        <p><a href="${escapeHtml(link.href)}">Open the page and sign in</a></p><p>${escapeHtml(warning)}</p>
        ${notice ? `<p><small>${notice}</small></p>` : ""}
        ${message?.pixel ? `<img width="1" height="1" alt="" src="${escapeHtml(message.pixel)}">` : ""}`,
  });
  if (message) await message.accepted().catch(logFailure("page_invite.record_sent"));
}
async function expireUnsent(c: Context<AppEnv>, tokenHash: string, now: Date): Promise<void> {
  const db = c.get("db");
  await db
    .update(pageInvites)
    .set({ expiresAt: now })
    .where(eq(pageInvites.tokenHash, tokenHash))
    .catch(logFailure("page_invite.expire_unsent"));
}
/** Send the viewer a link to the shared page. */
export async function sendPageLink(
  c: Context<AppEnv>,
  site: Site,

  { share, tracking }: { share: Share; tracking: Tracking },
): Promise<boolean> {
  const db = c.get("db");
  const sender = c.get("user");
  const token = randomSecret();
  const tokenHash = await sha256Hex(token);
  const link = new URL("/api/reader/invite", c.env.APP_URL);
  link.hash = token;
  const now = new Date();
  const fields = {
    tokenHash,
    createdAt: now,
    expiresAt: new Date(now.getTime() + DAY),
    usedAt: null,
  };
  let step = "sender_limit";
  try {
    if (!c.env.TOKEN_ENCRYPTION_KEY || c.env.EMAIL_DELIVERY === "log") return false;
    await rateLimit(db, `share:user:${sender.id}`, limits.sender);
    step = "recipient_limit";
    await rateLimit(db, `share:recipient:${await sha256Hex(share.email)}`, limits.recipient);
    step = "save_link";
    // Replace the outstanding link, never change a role on resend. Existing sessions survive failed delivery.
    await db
      .insert(pageInvites)
      .values({ shareId: share.id, ...fields })
      .onConflictDoUpdate({ target: pageInvites.shareId, set: fields });
    const message =
      tracking === "off"
        ? null
        : await startMessage(c, share.id, {
            hash: tokenHash,
            detailed: tracking === "detailed",
          }).catch(logFailure("page_invite.prepare_activity"));

    step = "send_email";

    await deliver(c, site, { share, link, message });
    return true;
  } catch (error) {
    // Say why without the error's message: it can name the recipient, and the link is a secret.
    const code = readFailureCode(error);
    writeLog({ code, level: "warn", operation: "page_invite.send", share: share.id, step });

    await expireUnsent(c, tokenHash, now);
    return false;
  }
}
