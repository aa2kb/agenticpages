import { lt } from "drizzle-orm";

import type { Site } from "../../db/schema";
import { frameTickets } from "../../db/schema";
import type { Db } from "../helpers/db";
import { encryptText, sha256Hex } from "../helpers/hash";
import { randomSecret, toBase64Url } from "../helpers/ids";
import { paused } from "../helpers/read-only";
import type { Bindings } from "../types";
import { clientTag } from "./client-tag";
import type { PausedHandoff } from "./frame-grant";
import { mayRead } from "./may-read";

type Credential = (typeof frameTickets.$inferSelect)["credential"];

const PAUSED_TTL = 15_000;
const TICKET_TTL = 60_000;
const DELETE_CODE = 127;
function isControl(char: string): boolean {
  const point = char.codePointAt(0) ?? 0;
  return point < 32 || point === DELETE_CODE;
}
type Entry = {
  site: Site;
  parent: string;
  email: string | null;
  path: string;
  credential?: Credential;
  request?: Request;
};
function hasControl(target: string): boolean {
  for (const char of target) if (isControl(char)) return true;
  return false;
}
function cleanPath(target: string): string {
  if (!/^\/(?!\/)/.test(target) || target.includes("\\") || hasControl(target)) {
    return "/";
  }
  const url = new URL(target, "https://frame.invalid");
  if (url.pathname.startsWith("//") || url.pathname.startsWith("/__ap/")) return "/";
  return url.pathname + url.search + url.hash;
}

/** Called only after the viewer has resolved the enabled parent host and identified the reader.
 * The opaque ticket is exchanged once. No email or reusable credential appears in the URL. */
export async function frameEntry(
  db: Db,
  env: Bindings,

  { site, parent, email, path, credential = null, request }: Entry,
): Promise<string | null> {
  if (!env.TOKEN_ENCRYPTION_KEY || !(await mayRead(db, site, { email, credential }))) return null;
  if (paused(env)) {
    if (!request) return null;
    const data: PausedHandoff = {
      t: "paused-frame",
      sid: site.id,
      ep: site.viewerEpoch,
      parent,
      email,
      credential,
      target: cleanPath(path),
      exp: Date.now() + PAUSED_TTL,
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
    expiresAt: new Date(now + TICKET_TTL),
  });
  return `https://${site.subdomain}.source.${env.BASE_DOMAIN}/__ap/start?t=${encodeURIComponent(
    ticket,
  )}`;
}
