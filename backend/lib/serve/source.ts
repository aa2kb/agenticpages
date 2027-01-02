import { and, eq, gt } from "drizzle-orm";

import type { Site } from "../../db/schema";
import { frameTickets } from "../../db/schema";
import type { Db } from "../helpers/db";
import { decryptText, encryptText, sha256Hex } from "../helpers/hash";
import { fromBase64Url } from "../helpers/ids";
import { logUnlessMalformed } from "../helpers/log-unless-malformed";
import { paused } from "../helpers/read-only";
import { workspaceViewerUrl } from "../services/subdomains";
import type { Bindings } from "../types";
import { readCookie } from "./access";
import { clientTag } from "./client-tag";
import type { FrameGrant, PausedHandoff } from "./frame-grant";
import { frameGrant, pausedHandoff } from "./frame-grant";
import { mayRead } from "./may-read";

const cookieName = "__Host-ap_frame";
const lifetime = 1800;

type Access = { db: Db; site: Site; parent: string; key: string; env: Bindings };
// Browsers load a PDF in <embed> or <object> as a navigation inside the page.
const pluginDests: ReadonlySet<string> = new Set(["embed", "object"]);
type Origin = {
  url: URL;
  dest: string;
  mode: string;
  ref: string | null;
  app: string;
  frame: boolean;
};
async function pausedEntry(
  key: string,
  request: Request,

  { ticket, site }: { ticket: string; site: Site },
): Promise<PausedHandoff | null> {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(ticket)) return null;
    const envelope = new TextDecoder().decode(fromBase64Url(ticket));
    const row = pausedHandoff.parse(JSON.parse(await decryptText(key, envelope)));
    const valid =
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

function originOf(request: Request, env: Bindings): Origin | null {
  const url = new URL(request.url);
  const dest = request.headers.get("sec-fetch-dest");
  const mode = request.headers.get("sec-fetch-mode");
  const app = new URL(env.APP_URL).origin;
  const ref = request.headers.get("referer");
  if (
    !dest ||
    !mode ||
    dest === "document" ||
    (mode === "navigate" && dest !== "iframe" && !pluginDests.has(dest)) ||
    url.protocol !== "https:"
  ) {
    return null;
  }
  const frame = dest === "iframe" && mode === "navigate";

  return { url, dest, mode, ref, app, frame };
}
async function exchange(
  request: Request,
  { db, site, parent, key, env }: Access,
  { url, frame, ref, app }: Origin,
): Promise<Response | null> {
  const ticket = url.searchParams.get("t");
  if (!ticket || request.method !== "GET" || !frame || !ref?.startsWith(`${app}/`)) return null;
  const [row] = paused(env)
    ? [await pausedEntry(key, request, { ticket, site })]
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
  if (!row || row.parent !== parent || !(await mayRead(db, site, row))) {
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
    } satisfies FrameGrant),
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

function isMeasurement(request: Request, { url, dest, mode }: Origin): boolean {
  // Never accept top-level navigation, including one carrying a valid reader cookie.
  // The tracker deliberately sends no referrer. It can only post data, never read files.
  return (
    request.method === "POST" &&
    url.pathname === "/__ap/measure" &&
    dest === "empty" &&
    mode === "cors" &&
    request.headers.get("origin") === url.origin &&
    request.headers.get("sec-fetch-site") === "same-origin"
  );
}
function canRead(request: Request, origin: Origin): boolean {
  const { url, dest, mode, ref, frame, app } = origin;
  const local = ref?.startsWith(`${url.origin}/`) === true || isMeasurement(request, origin);
  if (frame) return local || ref?.startsWith(`${app}/`) === true;
  const inPage = mode !== "navigate" || pluginDests.has(dest);

  return local && inPage && dest !== "document" && dest !== "serviceworker";
}
async function readGrant(
  request: Request,
  { db, site, key, parent }: Access,
): Promise<FrameGrant | null> {
  const value = readCookie(request, cookieName);
  if (!value) return null;
  let grant: FrameGrant;
  try {
    grant = frameGrant.parse(JSON.parse(await decryptText(key, value)));
  } catch (error) {
    return logUnlessMalformed("page_frame.read_cookie")(error);
  }
  if (
    !(grant.exp > Date.now()) ||
    grant.sid !== site.id ||
    grant.ep !== site.viewerEpoch ||
    grant.parent !== parent ||
    !(await mayRead(db, site, grant))
  ) {
    return null;
  }
  return grant;
}

/** Check the viewer grant before serving a page on its source origin. */
export async function sourceAccess(
  request: Request,
  db: Db,

  { env, site, workspace }: { env: Bindings; site: Site; workspace?: string | null | undefined },
): Promise<Response | FrameGrant | null> {
  const root = workspaceViewerUrl(env, site.subdomain, workspace);
  if (env.WORKSPACE_VIEWER === "1" && !root) return null;
  const parent = root ? new URL(root).hostname : `${site.subdomain}.${env.BASE_DOMAIN}`;
  const key = env.TOKEN_ENCRYPTION_KEY;

  const origin = originOf(request, env);
  if (!key || !origin) return null;
  const access = { db, site, key, parent, env };
  if (origin.url.pathname === "/__ap/start") return exchange(request, access, origin);
  if (!canRead(request, origin)) return null;
  return readGrant(request, access);
}
export { frameEntry } from "./frame-entry";
