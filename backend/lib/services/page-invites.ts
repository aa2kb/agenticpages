import { and, eq, gt, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

import { pageInvites, readers, siteShares, sites, workspaces } from "../../db/schema";
import type { Site } from "../../db/schema";
import { badRequest, conflict, forbidden, notFound } from "../helpers/errors";
import { sha256Hex } from "../helpers/hash";
import { randomSecret } from "../helpers/ids";
import { logFailure } from "../helpers/log-failure";
import { limits, clientIp, rateLimit } from "../helpers/ratelimit";
import { readFailureCode } from "../helpers/read-failure-code";
import { writeLog } from "../helpers/write-log";
import { assertSameOrigin } from "../middleware/auth";
import { escapeHtml, pageLayout } from "../serve/templates";
import type { AppEnv } from "../types";
import { describeInviteTracking } from "./describe-invite-tracking";
import { sendEmail } from "./email";
import { recordLink, startMessage } from "./invite-activity";
import { atLeast, pageRole } from "./permissions";
import { viewerUrl } from "./siteviews";

const DAY = 86_400_000;
const prefix = (c: Context<AppEnv>) =>
  c.env.APP_URL.startsWith("https:") ? "__Host-ap_inv_" : "ap_inv_";
type Share = typeof siteShares.$inferSelect;

/** Send the viewer a link to the shared page. */
export async function sendPageLink(
  c: Context<AppEnv>,
  site: Site,
  share: Share,
  tracking: "off" | "basic" | "detailed",
) {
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
        : await startMessage(c, share.id, tokenHash, tracking === "detailed").catch(
            logFailure("page_invite.prepare_activity"),
          );
    const notice = describeInviteTracking(message);
    const warning =
      "This personal link works once for 24 hours. Anyone with this link can use it. Please do not forward it.";
    const name = site.name.replaceAll(/[\r\n]/g, " ");
    step = "send_email";
    await sendEmail(c.env, db, {
      to: share.email,
      subject: "A page was shared with you on AgenticPages",
      text: `${
        sender.email
      } shared a page with you on AgenticPages.\n\nOpen the page and sign in:\n${link.href}\n\n${
        warning
      }\n\nPage: ${name}${notice ? `\n\n${notice}` : ""}`,
      html: `<p>${escapeHtml(sender.email)} shared <strong>${escapeHtml(name)}</strong> with you on AgenticPages.</p>
        <p><a href="${escapeHtml(link.href)}">Open the page and sign in</a></p><p>${warning}</p>
        ${notice ? `<p><small>${notice}</small></p>` : ""}
        ${message?.pixel ? `<img width="1" height="1" alt="" src="${escapeHtml(message.pixel)}">` : ""}`,
    });
    if (message) await message.accepted().catch(logFailure("page_invite.record_sent"));
    return true;
  } catch (error) {
    // Say why without the error's message: it can name the recipient, and the link is a secret.
    const code = readFailureCode(error);
    writeLog({ code, level: "warn", operation: "page_invite.send", share: share.id, step });
    await db
      .update(pageInvites)
      .set({ expiresAt: now })
      .where(eq(pageInvites.tokenHash, tokenHash))
      .catch(logFailure("page_invite.expire_unsent"));
    return false;
  }
}

/** Render the invitation confirmation page. */
export function invitationPage(c: Context<AppEnv>): string {
  if (new URL(c.req.url).origin !== new URL(c.env.APP_URL).origin) throw notFound();
  const nonce = randomSecret();
  c.header("cache-control", "private, no-store");
  c.header("referrer-policy", "no-referrer");
  c.header(
    "content-security-policy",
    `default-src 'none'; connect-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${
      nonce
    }'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  );
  // A mail preview GET neither sees nor spends the token. No app bundle, analytics, query string or third-party scripts.
  return pageLayout({
    title: "Open your page | AgenticPages",
    body: `<p role="status">Opening your page…</p><noscript>Enable JavaScript to open this invitation.</noscript>`,
    nonce,
    script: `
const token=location.hash.slice(1);
history.replaceState(null,"",location.pathname);
async function openPage(){
  if(document.visibilityState!=="visible")return;
  document.removeEventListener("visibilitychange",openPage);
  const status=document.querySelector("p");
  try {
    const res=await fetch("/api/reader/invite",{method:"POST",headers:{"content-type":"application/json","x-ap-csrf":"1"},body:JSON.stringify({token})});
    if(res.ok) return location.replace((await res.json()).viewerUrl);
    status.textContent=res.status===409?"A different email is signed in. Open the original email link in a private window.":"This invitation is no longer available. Ask the sender for a new link.";
  }catch{status.textContent="Connection failed. Reopen the link from your email."}
}
document.addEventListener("visibilitychange",openPage);
openPage();
`,
  });
}

/** Exchange a valid invitation for viewer access. */
export async function redeemPageLink(c: Context<AppEnv>, token: string, signedIn: string | null) {
  assertSameOrigin(c);
  if (new URL(c.req.url).origin !== new URL(c.env.APP_URL).origin || c.get("via") === "api_key") {
    throw forbidden();
  }
  const db = c.get("db");
  await rateLimit(db, `invite:open:${clientIp(c)}`, limits.inviteOpen);
  const hash = await sha256Hex(token);
  const valid = () =>
    and(
      eq(pageInvites.tokenHash, hash),
      gt(pageInvites.expiresAt, new Date()),
      isNull(pageInvites.usedAt),
    );
  const invalid = () => badRequest("This invitation is no longer available", "invalid_invite");
  const [row] = await db
    .select({ site: sites, email: siteShares.email, workspace: workspaces.workspaceSubdomain })
    .from(pageInvites)
    .innerJoin(siteShares, eq(pageInvites.shareId, siteShares.id))
    .innerJoin(sites, eq(siteShares.siteId, sites.id))
    .leftJoin(workspaces, eq(workspaces.id, sites.workspaceId))
    .where(valid());
  if (
    !row ||
    row.site.status !== "active" ||
    row.site.archivedAt ||
    !atLeast(await pageRole(db, row.site, { email: row.email }), "view")
  ) {
    throw invalid();
  }
  const { email, site } = row;
  const current = signedIn ?? (await invitedReader(c, site))?.email;
  if (current && current !== email) {
    throw conflict("A different email is signed in", "different_reader");
  }
  const session = randomSecret();
  const now = new Date();
  await db.insert(readers).values({ email, verifiedAt: now }).onConflictDoNothing();
  const [reader] = await db.select().from(readers).where(eq(readers.email, email));
  const [claimed] = await db
    .update(pageInvites)
    .set({
      usedAt: now,
      sessionHash: await sha256Hex(session),
      sessionExpiresAt: new Date(now.getTime() + 30 * DAY),
      readerEpoch: reader!.epoch,
    })
    .where(valid())
    .returning({ id: pageInvites.shareId });
  if (!claimed) throw invalid();
  await recordLink(c, hash, now.getTime()).catch(logFailure("page_invite.record_used"));
  if (!signedIn) {
    setCookie(c, prefix(c) + site.id, session, {
      path: "/",
      secure: c.env.APP_URL.startsWith("https:"),
      httpOnly: true,
      sameSite: "Lax",
      maxAge: 30 * 86_400,
    });
  }
  c.header("cache-control", "private, no-store");
  return { viewerUrl: viewerUrl(c.env, site, row.workspace) };
}

/** Resolve the reader identity associated with a current invitation. */
export async function invitedReader(c: Context<AppEnv>, site: Site) {
  const secret = getCookie(c, prefix(c) + site.id);
  if (!secret || site.archivedAt) return null;
  const inviteSession = await sha256Hex(secret);
  const [row] = await c
    .get("db")
    .select({ reader: readers, expires: pageInvites.sessionExpiresAt, role: siteShares.role })
    .from(pageInvites)
    .innerJoin(siteShares, eq(siteShares.id, pageInvites.shareId))
    .innerJoin(
      readers,
      and(eq(readers.email, siteShares.email), eq(readers.epoch, pageInvites.readerEpoch)),
    )
    .where(
      and(
        eq(pageInvites.sessionHash, inviteSession),
        eq(siteShares.siteId, site.id),
        gt(pageInvites.sessionExpiresAt, new Date()),
      ),
    );
  if (!row) return null;
  return {
    kind: "reader",
    email: row.reader.email,
    name: row.reader.name,
    userId: null,
    epoch: row.reader.epoch,
    expires: row.expires!.getTime(),
    platformAdmin: false,
    inviteRole: row.role,
    inviteSession,
  } as const;
}

/** Revoke invitation sessions and remove their cookies. */
export async function clearInvites(c: Context<AppEnv>): Promise<void> {
  for (const [name, secret] of Object.entries(getCookie(c))) {
    if (!name.startsWith(prefix(c)) || !/^st_[a-z0-9]{16}$/.test(name.slice(prefix(c).length))) {
      continue;
    }
    await c
      .get("db")
      .update(pageInvites)
      .set({ sessionHash: null })
      .where(eq(pageInvites.sessionHash, await sha256Hex(secret)));
    deleteCookie(c, name, { path: "/", secure: c.env.APP_URL.startsWith("https:") });
  }
}
