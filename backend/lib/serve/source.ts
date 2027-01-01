import { and, eq, gt, lt } from "drizzle-orm";

import { apiKeys, frameTickets, readers, sessions, users } from "../../db/schema";
import type { Site } from "../../db/schema";
import type { Db } from "../helpers/db";
import { sha256Hex, encryptText, decryptText } from "../helpers/hash";
import { fromBase64Url, randomSecret, toBase64Url } from "../helpers/ids";
import { logUnlessMalformed } from "../helpers/log-unless-malformed";
import { paused } from "../helpers/read-only";
import { hasAccountAccess } from "../services/account-access";
import { atLeast, pageRole } from "../services/permissions";
import { workspaceViewerUrl } from "../services/subdomains";
import type { Bindings } from "../types";
import { readCookie, validInviteSession } from "./access";

const cookieName = "__Host-ap_frame";
const lifetime = 1800;
type Credential = (typeof frameTickets.$inferSelect)["credential"];
type Grant = {
  credential: Credential;
  t: "frame";
  sid: string;
  ep: number;
  parent: string;
  email: string | null;
  exp: number;
};

function cleanPath(target: string) {
  if (
    !/^\/(?!\/)/.test(target) ||
    target.includes("\\") ||
    Array.from(target).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
  ) {
    return "/";
  }
  const url = new URL(target, "https://frame.invalid");
  if (url.pathname.startsWith("//") || url.pathname.startsWith("/__ap/")) return "/";
  return url.pathname + url.search + url.hash;
}

async function mayRead(db: Db, site: Site, email: string | null, credential: Credential) {
  if (credential && "readerEpoch" in credential) {
    if (!email || credential.expires <= Date.now()) return false;
    if (credential.inviteSession) {
      return validInviteSession(db, site, email, credential.inviteSession);
    }
    const [reader] = await db
      .select({ epoch: readers.epoch })
      .from(readers)
      .where(eq(readers.email, email));
    if (reader?.epoch !== credential.readerEpoch) return false;
  } else if (credential && "session" in credential) {
    const [session] = await db
      .select({ expires: sessions.expiresAt, user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(sessions.id, credential.session));
    if (!session || session.expires.getTime() <= Date.now() || !hasAccountAccess(session.user)) {
      return false;
    }
  } else if (credential && "apiKey" in credential) {
    const [key] = await db
      .select({ revoked: apiKeys.revokedAt, user: users })
      .from(apiKeys)
      .innerJoin(users, eq(users.id, apiKeys.userId))
      .where(eq(apiKeys.id, credential.apiKey));
    if (!key || key.revoked || !hasAccountAccess(key.user)) return false;
  }
  return atLeast(await pageRole(db, site, { email }), "view");
}

// During a write freeze the normal one-use database ticket cannot be issued or consumed.
// Bind the short-lived encrypted handoff to this client and recheck the underlying grant on every read.
const clientTag = (r: Request) =>
  sha256Hex(JSON.stringify([r.headers.get("cf-connecting-ip"), r.headers.get("user-agent")]));
type Handoff = Omit<Grant, "t"> & { t: "paused-frame"; target: string; client: string };

async function pausedEntry(key: string, request: Request, ticket: string, site: Site) {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(ticket)) return null;
    const envelope = new TextDecoder().decode(fromBase64Url(ticket));
    const row = JSON.parse(await decryptText(key, envelope)) as Handoff;
    const valid =
      row.t === "paused-frame" &&
      row.sid === site.id &&
      row.ep === site.viewerEpoch &&
      row.exp > Date.now() &&
      row.client === (await clientTag(request));
    return valid ? row : null;
  } catch (error) {
    // Invalid handoffs have the same response as unknown tickets.
    return logUnlessMalformed("page_frame.read_handoff")(error);
  }
}

/** Called only after the viewer has resolved the enabled parent host and identified the reader.
 * The opaque ticket is exchanged once. No email or reusable credential appears in the URL. */
export async function frameEntry(
  db: Db,
  env: Bindings,
  site: Site,
  parent: string,
  email: string | null,
  path: string,
  credential: Credential = null,
  request?: Request,
) {
  if (!env.TOKEN_ENCRYPTION_KEY || !(await mayRead(db, site, email, credential))) return null;
  if (paused(env)) {
    if (!request) return null;
    const data: Handoff = {
      t: "paused-frame",
      sid: site.id,
      ep: site.viewerEpoch,
      parent,
      email,
      credential,
      target: cleanPath(path),
      exp: Date.now() + 15_000,
      client: await clientTag(request),
    };
    // The console only accepts a single opaque base64url component, just like a writable ticket.
    const envelope = await encryptText(env.TOKEN_ENCRYPTION_KEY, JSON.stringify(data));
    const ticket = toBase64Url(new TextEncoder().encode(envelope));
    return `https://${site.subdomain}.source.${env.BASE_DOMAIN}/__ap/start?t=${encodeURIComponent(
      ticket,
    )}`;
  }
  const ticket = randomSecret(32);
  const now = Date.now();
  await db.delete(frameTickets).where(lt(frameTickets.expiresAt, new Date(now)));
  await db.insert(frameTickets).values({
    digest: await sha256Hex(ticket),
    siteId: site.id,
    epoch: site.viewerEpoch,
    parent,
    email,
    credential,
    target: cleanPath(path),
    expiresAt: new Date(now + 60_000),
  });
  return `https://${site.subdomain}.source.${env.BASE_DOMAIN}/__ap/start?t=${encodeURIComponent(
    ticket,
  )}`;
}

export async function sourceAccess(
  request: Request,
  db: Db,
  env: Bindings,
  site: Site,
  workspace?: string | null,
) {
  const root = workspaceViewerUrl(env, site.subdomain, workspace);
  if (env.WORKSPACE_VIEWER === "1" && !root) return null;
  const parent = root ? new URL(root).hostname : `${site.subdomain}.${env.BASE_DOMAIN}`;
  const key = env.TOKEN_ENCRYPTION_KEY;
  const url = new URL(request.url);
  const dest = request.headers.get("sec-fetch-dest");
  const mode = request.headers.get("sec-fetch-mode");
  const app = new URL(env.APP_URL).origin;
  const ref = request.headers.get("referer");
  if (
    !key ||
    dest === "document" ||
    (mode === "navigate" && dest !== "iframe") ||
    url.protocol !== "https:" ||
    !dest ||
    !mode
  ) {
    return null;
  }
  const frame = dest === "iframe" && mode === "navigate";
  if (url.pathname === "/__ap/start") {
    const ticket = url.searchParams.get("t");
    if (!ticket || request.method !== "GET" || !frame || !ref?.startsWith(`${app}/`)) return null;
    const [row] = paused(env)
      ? [await pausedEntry(key, request, ticket, site)]
      : await db
          .delete(frameTickets)
          .where(
            and(
              eq(frameTickets.digest, await sha256Hex(ticket)),
              eq(frameTickets.siteId, site.id),
              eq(frameTickets.epoch, site.viewerEpoch),
              gt(frameTickets.expiresAt, new Date()),
            ),
          )
          .returning();
    if (!row || row.parent !== parent || !(await mayRead(db, site, row.email, row.credential))) {
      return null;
    }
    const token = await encryptText(
      key,
      JSON.stringify({
        t: "frame",
        sid: site.id,
        ep: site.viewerEpoch,
        parent: row.parent,
        credential: row.credential,
        email: row.email,
        exp: Date.now() + lifetime * 1000,
      } satisfies Grant),
    );
    return new Response(null, {
      status: 303,
      headers: {
        location: row.target,
        "cache-control": "private, no-store",
        "referrer-policy": "origin",
        "set-cookie": `${cookieName}=${
          token
        }; Path=/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=${lifetime}`,
      },
    });
  }
  // Never accept top-level navigation, including one carrying a valid reader cookie.
  // The tracker deliberately sends no referrer. It can only post data, never read files.
  const measurement =
    request.method === "POST" &&
    url.pathname === "/__ap/measure" &&
    dest === "empty" &&
    mode === "cors" &&
    request.headers.get("origin") === url.origin &&
    request.headers.get("sec-fetch-site") === "same-origin";
  const local = ref?.startsWith(`${url.origin}/`) || measurement;
  if (
    frame
      ? !local && !ref?.startsWith(`${app}/`)
      : !local || mode === "navigate" || dest === "document" || dest === "serviceworker"
  ) {
    return null;
  }
  const value = readCookie(request, cookieName);
  if (!value) return null;
  let grant: Grant;
  try {
    grant = JSON.parse(await decryptText(key, value));
  } catch (error) {
    return logUnlessMalformed("page_frame.read_cookie")(error);
  }
  if (
    !grant ||
    !(grant.exp > Date.now()) ||
    grant.t !== "frame" ||
    grant.sid !== site.id ||
    grant.ep !== site.viewerEpoch ||
    grant.parent !== parent ||
    !(await mayRead(db, site, grant.email, grant.credential))
  ) {
    return null;
  }
  return grant;
}
