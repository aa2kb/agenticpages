/**
 * The viewer gate: `/__ap/gate/*` on every site host. A viewer proves an email with a 6-digit code and gets a
 * cookie for this host only. Codes: 10 minutes, 5 tries, single use, stored as a hash.
 */
import { and, desc, eq, lt, sql } from "drizzle-orm";

import type { Site } from "../../db/schema";
import { gateCodes, viewerActivity } from "../../db/schema";
import type { Db } from "../helpers/db";
import { HttpError } from "../helpers/errors";
import { sha256Hex, timingSafeEqual } from "../helpers/hash";
import { newId } from "../helpers/ids";
import { isRecord } from "../helpers/is-record";
import { logFailure } from "../helpers/log-failure";
import { randomCode } from "../helpers/random-code";
import { limits, rateLimit } from "../helpers/ratelimit";
import { sendEmail } from "../services/email";
import type { Bindings } from "../types";
import { clearViewerCookie, mayViewPrivate, viewerCookie, viewerEmail } from "./access";
import { challenge, verified } from "./measure";

const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;

const json = (data: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  Response.json(data, {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
const err = (status: number, code: string, message: string): Response =>
  json({ error: { code, message } }, status);

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

const codeHash = async (site: Site, email: string, code: string): Promise<string> =>
  sha256Hex(`${site.id}|${email}|${code}`);

async function readJson(request: Request): Promise<Record<string, unknown>> {
  // Not a form content type, so another site can't post here without a CORS preflight.
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    throw new HttpError(400, "invalid_request", "Send JSON");
  }
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    throw new HttpError(403, "forbidden", "Cross-site requests are not allowed here");
  }
  try {
    const body: unknown = await request.json();
    return isRecord(body) ? body : {};
  } catch {
    throw new HttpError(400, "invalid_request", "Send valid JSON");
  }
}

type GateContext = { env: Bindings; db: Db; request: Request; site: Site };

const MINUTE_MS = 60_000;
function textField(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  return "";
}
async function gateInfo({ site, env, request }: GateContext): Promise<Response> {
  const email = site.accessLevel === "public" ? null : await viewerEmail(env, request, site);
  return json({
    name: site.name,
    accessLevel: site.accessLevel,
    authenticated: Boolean(email),
    email,
  });
}

/** Handle the viewer's request to send or verify a sign-in code. */
export async function handleGate(action: string, gate: GateContext): Promise<Response> {
  const { request } = gate;
  try {
    if (action === "info" && request.method === "GET") {
      return await gateInfo(gate);
    }
    return await changeGate(action, gate);
  } catch (error) {
    if (error instanceof HttpError) return err(error.status, error.code, error.message);
    throw error;
  }
}

async function sendCode({ env, db, request, site }: GateContext): Promise<Response> {
  const body = await readJson(request);

  const email = textField(body.email).toLowerCase();
  if (!EMAIL_RE.test(email)) return err(400, "invalid_email", "Enter a valid email address");
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  await rateLimit(db, `gate:ip:${ip}`, limits.gateIp);
  await rateLimit(db, `gate:email:${site.id}:${email}`, limits.gateEmail);
  const reply = json({
    ok: true,
    message:
      site.accessLevel === "gated"
        ? "We sent a code to your email."
        : "If this email has access, a code is on its way.",
  });
  // Private sites answer the same way for everyone, so the list of people can't be guessed.
  if (site.accessLevel !== "gated" && !(await mayViewPrivate(db, site, email))) return reply;
  const code = randomCode();
  await db.delete(gateCodes).where(and(eq(gateCodes.siteId, site.id), eq(gateCodes.email, email)));
  await db.delete(gateCodes).where(lt(gateCodes.expiresAt, new Date())); // keep the table small
  const id = newId("gc");
  await db.insert(gateCodes).values({
    id,
    siteId: site.id,
    email,
    codeHash: await codeHash(site, email, code),
    expiresAt: new Date(Date.now() + CODE_MINUTES * MINUTE_MS),
  });
  await sendEmail(env, db, {
    to: email,
    subject: `Your code for ${site.name}: ${code}`,
    text: `Your code to open "${site.name}" is ${code}.\n\nIt works for ${CODE_MINUTES} minutes. If you didn't ask for it, ignore this email.`,
  });
  await challenge(db, site, { req: request, id }).catch(logFailure("reader.link_browser"));
  return reply;
}

async function verifyCode({ env, db, request, site }: GateContext): Promise<Response> {
  const body = await readJson(request);

  const email = textField(body.email).toLowerCase();
  const code = textField(body.code);
  if (!EMAIL_RE.test(email) || !/^\d{6}$/.test(code)) {
    return err(400, "invalid_request", "Enter your email and the 6-digit code");
  }
  await rateLimit(
    db,
    `gate:verify-ip:${request.headers.get("cf-connecting-ip") ?? "unknown"}`,
    limits.gateVerify,
  );

  return consumeCode({ env, db, request, site }, email, code);
}
async function consumeCode(
  { env, db, request, site }: GateContext,
  email: string,
  code: string,
): Promise<Response> {
  const [row] = await db
    .select()
    .from(gateCodes)
    .where(and(eq(gateCodes.siteId, site.id), eq(gateCodes.email, email)))
    .orderBy(desc(gateCodes.createdAt))
    .limit(1);
  const bad = (): Response => err(400, "invalid_code", "That code is wrong or has expired");
  if (!row || row.expiresAt.getTime() < Date.now()) return bad();
  // Count the try first, in one statement, so parallel guesses can't beat the limit.
  const [tried] = await db
    .update(gateCodes)
    .set({ attempts: sql`${gateCodes.attempts} + 1` })
    .where(and(eq(gateCodes.id, row.id), lt(gateCodes.attempts, MAX_ATTEMPTS)))
    .returning({ attempts: gateCodes.attempts });
  if (!tried) return err(429, "too_many_attempts", "Too many wrong codes. Ask for a new code");
  if (!timingSafeEqual(await codeHash(site, email, code), row.codeHash)) return bad();
  const [used] = await db
    .delete(gateCodes)
    .where(eq(gateCodes.id, row.id))
    .returning({ id: gateCodes.id });
  if (!used) return bad(); // someone else used it first
  if (site.accessLevel !== "gated" && !(await mayViewPrivate(db, site, email))) return bad();
  await verified(db, request, { id: row.id, email }).catch(logFailure("reader.record_verified"));
  await db.insert(viewerActivity).values({ id: newId("va"), email, siteId: site.id });
  return json({ ok: true, email }, 200, {
    "set-cookie": await viewerCookie(env, request, { site, email, challenge: row.id }),
  });
}

async function changeGate(action: string, gate: GateContext): Promise<Response> {
  const { request, site, env } = gate;
  if (request.method !== "POST") return err(405, "method_not_allowed", "Use POST");
  if (site.accessLevel === "public") return err(400, "not_gated", "This site is public");
  if (!env.TOKEN_ENCRYPTION_KEY) {
    return err(503, "not_configured", "Sign-in isn't available right now");
  }
  if (action === "logout") {
    return json({ ok: true }, 200, { "set-cookie": clearViewerCookie(request) });
  }
  if (action === "send-code") return sendCode(gate);
  if (action === "verify-code") return verifyCode(gate);
  return err(404, "not_found", "No such endpoint");
}
