import type { OpenAPIHono } from "@hono/zod-openapi";
/**
 * The page viewer on an enabled domain: who is reading, whether they may open the page, the frame address,
 * the workspace header and the comments switch. Also reader sign-in: people without an account verify their email
 * with a code on the app host so they can open shared pages and comment. See docs/features/team-workspaces.md.
 */
import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

import {
  comments,
  pageViewDays,
  pageVisits,
  readerOpens,
  viewerDeviceDays,
  readerCodes,
  readers,
  sites,
  users,
  workspaces,
} from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import {
  emailImage,
  openInvite,
  useInvite,
  readerSendCode,
  readerVerify,
  readerLogout,
  readerMe,
} from "../contracts/reader";
import { viewPage } from "../contracts/viewer";
import type { Db } from "../helpers/db";
import { HttpError, badRequest, notFound } from "../helpers/errors";
import { sha256Hex, signToken, timingSafeEqual, verifyToken } from "../helpers/hash";
import { newId } from "../helpers/ids";
import { logFailure } from "../helpers/log-failure";
import type { z } from "../helpers/openapi";
import { limits, clientIp, limitRequest } from "../helpers/ratelimit";
import { paused } from "../helpers/read-only";
import { readTokenSecret } from "../helpers/read-token-secret";
import { readerClaims } from "../helpers/token-claims";
import { assertSameOrigin } from "../middleware/auth";
import { challenge, dimensions, privateRequest, verified } from "../serve/measure";
import { frameEntry } from "../serve/source";
import { viewerParent, usesSource } from "../serve/viewer-shell";
import { sendEmail } from "../services/email";
import { invitationImage } from "../services/invite-activity";
import {
  clearInvites,
  invitationPage,
  invitedReader,
  redeemPageLink,
} from "../services/page-invites";
import { atLeast, pageRole } from "../services/permissions";
import type { PageRole } from "../services/permissions";
import { siteUrl } from "../services/sites";
import { viewerUrl } from "../services/siteviews";
import { workspaceViewerUrl } from "../services/subdomains";
import { displayName } from "../services/workspaces";
import type { AppEnv } from "../types";

const READER_DAYS = 30;
const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const ENTER_SECONDS = 120;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

/** Choose the reader cookie name for this connection. */
export const readerCookieName = (appUrl: string) =>
  appUrl.startsWith("https:") ? "__Host-ap_reader" : "ap_reader";

export type Identity =
  | { kind: "user"; userId: string; email: string; name: string | null; platformAdmin: boolean }
  | {
      kind: "reader";
      inviteRole?: "view" | "comment";
      inviteSession?: string | undefined;
      epoch: number;
      expires: number;
      challenge?: string | undefined;
      userId: null;
      email: string;
      name: string | null;
      platformAdmin: false;
    }
  | { kind: "anonymous"; userId: null; email: null; name: null; platformAdmin: false };

const ANONYMOUS: Identity = {
  kind: "anonymous",
  userId: null,
  email: null,
  name: null,
  platformAdmin: false,
};

/** The signed-in user (API key or console session), else a verified reader (cookie on the app host), else nobody. */
export async function identify(c: Context<AppEnv>): Promise<Identity> {
  const user = c.get("user");
  if (user) {
    return {
      kind: "user",
      userId: user.id,
      email: user.email.toLowerCase(),
      name: displayName(user),
      platformAdmin: user.isAdmin,
    };
  }
  const key = c.env.TOKEN_ENCRYPTION_KEY;
  const value = getCookie(c, readerCookieName(c.env.APP_URL));
  if (!key || !value) return ANONYMOUS;
  const claims = await verifyToken(key, value, readerClaims);
  if (!claims || claims.exp < Date.now()) return ANONYMOUS;
  const [row] = await c
    .get("db")
    .select()
    .from(readers)
    .where(eq(readers.email, claims.em))
    .limit(1);
  if (!row || row.epoch !== claims.ep) return ANONYMOUS;
  return {
    kind: "reader",
    epoch: claims.ep,
    expires: claims.exp,
    challenge: claims.challenge,
    userId: null,
    email: row.email,
    name: row.name,
    platformAdmin: false,
  };
}

/** Resolve the identity presented to a page. */
export async function pageIdentity(c: Context<AppEnv>, site: Site): Promise<Identity> {
  const who = await identify(c);
  return who.kind === "anonymous" ? ((await invitedReader(c, site)) ?? who) : who;
}

/** Select the identity fields used to check page permissions. */
export const whoOf = (id: Identity) => ({
  inviteRole: id.kind === "reader" ? id.inviteRole : undefined,
  userId: id.userId,
  email: id.email,
  platformAdmin: id.platformAdmin,
});

/** A page by its name, if it is live (not deleted, suspended or archived). */
export async function liveSiteByLabel(db: Db, label: string): Promise<Site | null> {
  const [site] = await db
    .select()
    .from(sites)
    .where(
      and(
        eq(sites.subdomain, label.toLowerCase()),
        eq(sites.status, "active"),
        isNull(sites.archivedAt),
      ),
    )
    .limit(1);
  return site ?? null;
}

/** Look up a site's workspace for the viewer. */
export async function workspaceOf(
  db: Db,
  site: Pick<Site, "workspaceId">,
): Promise<Workspace | null> {
  if (!site.workspaceId) return null;
  const [ws] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, site.workspaceId))
    .limit(1);
  return ws ?? null;
}

/** Workspace setting with the page's own override. */
export const commentVisibilityFor = (site: Site, ws: Workspace | null) =>
  site.commentVisibility ?? ws?.commentVisibility ?? "all";

const day = (d = new Date()): string => d.toISOString().slice(0, 10);

async function track(c: Context<AppEnv>, site: Site, ws: Workspace | null, who: Identity) {
  const db = c.get("db");
  const now = new Date();
  if (!site.analyticsEnabled || (ws && !ws.analyticsEnabled) || privateRequest(c.req.raw)) return;
  const { device, browser, platform } = dimensions(c.req.raw);
  const siteId = site.id;
  const today = day(now);
  const visitor =
    who.email ??
    `anon:${(await sha256Hex(`${today}|${clientIp(c)}|${c.req.header("user-agent") ?? ""}`)).slice(0, 16)}`;
  // Only signed-in readers of protected pages or page-specific invitation sessions get a personal timeline.
  const reader =
    site.accessLevel !== "public" || (who.kind === "reader" && who.inviteSession)
      ? who.email
      : null;
  await db.transaction(async (tx) => {
    await tx
      .insert(pageViewDays)
      .values({ siteId, day: today, visitor, known: Boolean(who.email), views: 1 })
      .onConflictDoUpdate({
        target: [pageViewDays.siteId, pageViewDays.day, pageViewDays.visitor],
        set: { views: sql`${pageViewDays.views} + 1` },
      });
    await tx
      .insert(viewerDeviceDays)
      .values({ siteId, day: today, device, views: 1 })
      .onConflictDoUpdate({
        target: [viewerDeviceDays.siteId, viewerDeviceDays.day, viewerDeviceDays.device],
        set: { views: sql`${viewerDeviceDays.views} + 1` },
      });
    if (who.email) {
      await tx
        .insert(pageVisits)
        .values({ siteId, email: who.email, views: 1, firstAt: now, lastAt: now })
        .onConflictDoUpdate({
          target: [pageVisits.siteId, pageVisits.email],
          set: { views: sql`${pageVisits.views} + 1`, lastAt: now },
        });
    }
    if (reader) {
      await tx.insert(readerOpens).values({
        id: crypto.randomUUID(),
        siteId,
        reader,
        device,
        at: now.getTime(),
        version: site.activeVersion,
        ...(ws?.detailedAnalytics ? { browser, platform } : {}),
      });
    }
  });
}

/** Reader requests that change data come from the viewer itself. */
function sameOrigin(c: Context<AppEnv>): void {
  if (c.get("via") === "api_key") return;
  assertSameOrigin(c);
}

const codeHash = (email: string, code: string) => sha256Hex(`reader|${email}|${code}`);

function randomCode(): string {
  const max = 4_294_967_296 - (4_294_967_296 % 1_000_000);
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0]! >= max);
  return String(buf[0]! % 1_000_000).padStart(6, "0");
}

/** Assemble the page frame and viewer controls for this identity. */
export async function viewFor(
  c: Context<AppEnv>,
  site: Site,
  who: Identity,
  path = "/",
  proof?: string,
) {
  const db = c.get("db");
  const ws = await workspaceOf(db, site);
  const root = workspaceViewerUrl(c.env, site.subdomain, ws?.workspaceSubdomain);
  if (c.env.WORKSPACE_VIEWER === "1" && !root) throw notFound("No such page");
  const role: PageRole = await pageRole(db, site, whoOf(who), ws);
  const allowed = atLeast(role, "view");
  const access = allowed ? "allow" : who.kind === "anonymous" ? "sign_in" : "forbidden";
  let frameUrl: string | null = null;
  const to = path.startsWith("/") && !path.startsWith("//") ? path : "/";
  if (allowed && usesSource(c.env, site.subdomain)) {
    if (proof) {
      const parent = await viewerParent(c.env, site, proof);
      if (!parent) throw notFound("No such page");
      if (parent !== new URL(root ?? siteUrl(c.env, site)).hostname) throw notFound("No such page");
      const session = c.get("session");
      const key = c.get("apiKey");
      const credential =
        who.kind === "reader"
          ? {
              readerEpoch: who.epoch,
              expires: who.expires,
              challenge: who.challenge,
              inviteSession: who.inviteSession,
            }
          : session
            ? { session: session.id }
            : key
              ? { apiKey: key.id }
              : null;
      if (who.kind === "user" && !credential) throw notFound("No such session");
      frameUrl = await frameEntry(db, c.env, site, parent, who.email, to, credential, c.req.raw);
      if (!frameUrl) throw notFound("No such page");
    }
  } else if (allowed) {
    if (site.accessLevel === "public") frameUrl = `${siteUrl(c.env, site)}${to}`;
    else if (who.email && c.env.TOKEN_ENCRYPTION_KEY) {
      const t = await signToken(c.env.TOKEN_ENCRYPTION_KEY, {
        t: "enter",
        inviteSession: who.kind === "reader" ? who.inviteSession : undefined,
        challenge: who.kind === "reader" ? who.challenge : undefined,
        sid: site.id,
        em: who.email,
        ep: site.viewerEpoch,
        exp: Date.now() + ENTER_SECONDS * 1000,
      });
      frameUrl = `${siteUrl(c.env, site)}/__ap/enter?t=${encodeURIComponent(t)}&to=${encodeURIComponent(to)}`;
    }
  }
  const enabled = site.commentsEnabled && (ws?.commentsEnabled ?? true);
  const [[owner], [{ n }]] = await Promise.all([
    allowed ? db.select().from(users).where(eq(users.id, site.ownerId)).limit(1) : [],
    allowed && enabled
      ? db
          .select({ n: sql<number>`count(*)` })
          .from(comments)
          .where(
            and(
              eq(comments.siteId, site.id),
              isNull(comments.deletedAt),
              isNull(comments.parentId),
              isNull(comments.resolvedAt),
            ),
          )
      : [{ n: 0 }],
  ]);
  return {
    access,
    role,
    me: { kind: who.kind, email: who.email, name: who.name },
    page: allowed
      ? {
          id: site.id,
          name: site.name,
          subdomain: site.subdomain,
          kind: site.kind,
          url: root ?? siteUrl(c.env, site),
          viewerUrl: viewerUrl(c.env, site, ws?.workspaceSubdomain),
          owner: { name: displayName(owner), email: owner?.email ?? "" },
          updatedAt: site.updatedAt.toISOString(),
        }
      : null,
    ...(usesSource(c.env, site.subdomain) ? { domainViewer: true } : {}),
    frameUrl,
    header: {
      workspaceName: ws?.name ?? null,
      showName: ws?.headerShowName ?? true,
      label: ws?.headerLabel ?? null,
      notice: ws?.headerNotice ?? null,
      enabled: site.headerEnabled,
      logo: ws?.headerLogo ?? null,
      background: ws?.headerBackground ?? null,
      text: ws?.headerText ?? null,
      accent: ws?.headerAccent ?? null,
    },
    comments: {
      enabled,
      visibility: commentVisibilityFor(site, ws),
      canComment: enabled && who.kind !== "anonymous" && atLeast(role, "comment"),
      canSeeInternal: atLeast(role, "edit"),
      count: Number(n ?? 0),
    },
    ws,
  } as const;
}

/** Register viewer identity and reader verification endpoints. */
export function registerViewer(api: OpenAPIHono<AppEnv>): void {
  api.openapi(emailImage, invitationImage);
  api.openapi(openInvite, (c) => c.html(invitationPage(c), 200));
  api.openapi(useInvite, async (c) => {
    const who = await identify(c);
    return c.json(await redeemPageLink(c, c.req.valid("json").token, who.email), 200);
  });
  api.openapi(viewPage, async (c) => {
    const { label } = c.req.valid("param");
    const q = c.req.valid("query");
    const site = await liveSiteByLabel(c.get("db"), label);
    if (!site) throw notFound("No such page");
    const who = await pageIdentity(c, site);
    const { ws, ...view } = await viewFor(
      c,
      site,
      who,
      q.path ?? "/",
      c.req.header("X-AP-Viewer-Proof"),
    );
    if (
      !paused(c.env) &&
      view.access === "allow" &&
      q.track !== "false" &&
      (!view.domainViewer || view.frameUrl)
    ) {
      await track(c, site, ws, who).catch(logFailure("analytics.record_view"));
    }
    c.header("cache-control", "private, no-store");
    return c.json(view, 200);
  });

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
      expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
    });
    await sendEmail(c.env, db, {
      to: email,
      subject: `Your AgenticPages code: ${code}`,
      text: `Your code to open shared pages and comment is ${code}.\n\nIt works for ${CODE_MINUTES} minutes. If you didn't ask for it, ignore this email.`,
    });
    const { label } = c.req.valid("json");
    if (label) {
      await liveSiteByLabel(db, label)
        .then(async (site) => {
          if (site && atLeast(await pageRole(db, site, { email }), "view")) {
            await challenge(db, site, c.req.raw, id);
          }
        })
        .catch(logFailure("reader.link_browser"));
    }
    return c.json({ ok: true as const }, 200);
  });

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
    const [row] = await db
      .select()
      .from(readerCodes)
      .where(eq(readerCodes.email, email))
      .orderBy(desc(readerCodes.createdAt))
      .limit(1);
    const bad = (): HttpError => badRequest("That code is wrong or has expired", "invalid_code");
    if (!row || row.expiresAt.getTime() < Date.now()) throw bad();
    const [tried] = await db
      .update(readerCodes)
      .set({ attempts: sql`${readerCodes.attempts} + 1` })
      .where(and(eq(readerCodes.id, row.id), lt(readerCodes.attempts, MAX_ATTEMPTS)))
      .returning({ attempts: readerCodes.attempts });
    if (!tried) {
      throw new HttpError(429, "too_many_attempts", "Too many wrong codes. Ask for a new code");
    }
    if (!timingSafeEqual(await codeHash(email, body.code), row.codeHash)) throw bad();
    const [used] = await db
      .delete(readerCodes)
      .where(eq(readerCodes.id, row.id))
      .returning({ id: readerCodes.id });
    if (!used) throw bad();
    await verified(db, c.req.raw, row.id, email).catch(logFailure("reader.record_verified"));
    const name = body.name?.trim() || null;
    const [reader] = await db
      .insert(readers)
      .values({ email, name, verifiedAt: new Date() })
      .onConflictDoUpdate({
        target: readers.email,
        set: { verifiedAt: new Date(), ...(name ? { name } : {}) },
      })
      .returning();
    const token = await signToken(secret, {
      t: "reader",
      challenge: row.id,
      em: email,
      ep: reader!.epoch,
      exp: Date.now() + READER_DAYS * 86_400_000,
    } satisfies z.infer<typeof readerClaims>);
    setCookie(c, readerCookieName(c.env.APP_URL), token, {
      httpOnly: true,
      secure: c.env.APP_URL.startsWith("https:"),
      sameSite: "Lax",
      path: "/",
      maxAge: READER_DAYS * 86_400,
    });
    return c.json({ me: { kind: "reader" as const, email, name: reader!.name } }, 200);
  });

  api.openapi(readerLogout, async (c) => {
    sameOrigin(c);
    const who = await identify(c);
    if (who.kind === "reader") {
      await c
        .get("db")
        .update(readers)
        .set({ epoch: sql`${readers.epoch} + 1` })
        .where(eq(readers.email, who.email));
    }
    await clearInvites(c);
    deleteCookie(c, readerCookieName(c.env.APP_URL), {
      path: "/",
      secure: c.env.APP_URL.startsWith("https:"),
    });
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(readerMe, async (c) => {
    const who = await identify(c);
    c.header("cache-control", "private, no-store");
    return c.json({ me: { kind: who.kind, email: who.email, name: who.name } }, 200);
  });
}
