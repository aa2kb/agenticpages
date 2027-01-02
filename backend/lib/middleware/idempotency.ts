import { and, eq, lt } from "drizzle-orm";
/**
 * `Idempotency-Key` on creates: the same key and the same request within 24 hours returns the first response
 * (with `Idempotent-Replayed: true`) instead of creating twice. Docs: docs/features/api-conventions.md.
 */
import type { Context, MiddlewareHandler } from "hono";

import { idempotencyKeys } from "../../db/schema";
import { HttpError, badRequest } from "../helpers/errors";
import { decryptText, encryptText, sha256Hex } from "../helpers/hash";
import { logFailure } from "../helpers/log-failure";
import type { AppEnv } from "../types";

export const IDEMPOTENCY_HEADER = "Idempotency-Key";
export const REPLAYED_HEADER = "Idempotent-Replayed";
const ONE_HOUR_MS = 3_600_000;
export const IDEMPOTENCY_TTL_MS = 24 * ONE_HOUR_MS;
const PRUNE_PROBABILITY = 0.02;
const REDIRECT_STATUS = 300;
const KEY_PATTERN = /^[\u0021-\u007E]{1,255}$/;

/** Operations that take `Idempotency-Key` (operationId, method, path). */
export const IDEMPOTENT_OPERATIONS: readonly {
  operationId: string;
  method: string;
  pattern: RegExp;
}[] = [
  { operationId: "createSite", method: "POST", pattern: /^\/api\/sites$/ },
  { operationId: "createVersion", method: "POST", pattern: /^\/api\/sites\/[^/]+\/versions$/ },
  { operationId: "createApiKey", method: "POST", pattern: /^\/api\/api-keys$/ },
  { operationId: "addSiteDomain", method: "POST", pattern: /^\/api\/sites\/[^/]+\/domains$/ },
  { operationId: "createApp", method: "POST", pattern: /^\/api\/apps$/ },
];
export const IDEMPOTENT_OPERATION_IDS: ReadonlySet<string> = new Set(
  IDEMPOTENT_OPERATIONS.map((o) => o.operationId),
);

function pendingRequest(): HttpError {
  return new HttpError(409, "idempotency_in_progress", {
    message: "A request with this Idempotency-Key is still running. Try again shortly",
    headers: { "Retry-After": "1" },
  });
}
type SavedRequest = typeof idempotencyKeys.$inferSelect;
async function replayResponse(
  found: SavedRequest,
  requestHash: string,
  secret: string,
): Promise<Response> {
  if (found.requestHash !== requestHash) {
    throw new HttpError(
      422,
      "idempotency_key_reused",
      "This Idempotency-Key was used for a different request. Use a new key",
    );
  }
  if (found.status === null || !found.responseCipher) throw pendingRequest();
  return new Response(await decryptText(secret, found.responseCipher), {
    status: found.status,
    headers: {
      "content-type": found.contentType ?? "application/json",
      [REPLAYED_HEADER]: "true",
    },
  });
}

type ReplayRequest = { key: string; userId: string; secret: string };
function readReplayKey(
  c: Context<AppEnv>,
  user: AppEnv["Variables"]["user"] | undefined,
): ReplayRequest | null {
  const raw = c.req.header(IDEMPOTENCY_HEADER);
  const secret = c.env.TOKEN_ENCRYPTION_KEY;
  if (raw === undefined || !user || !secret) return null;
  if (!IDEMPOTENT_OPERATIONS.some((o) => o.method === c.req.method && o.pattern.test(c.req.path))) {
    return null;
  }
  const key = raw.trim();
  if (!KEY_PATTERN.test(key)) {
    throw badRequest(
      "Idempotency-Key must be 1 to 255 visible ASCII characters",
      "invalid_idempotency_key",
    );
  }
  return { key, userId: user.id, secret };
}
/** Claim a create request before the handler runs, then retain only successful responses for replay. */
export const idempotency: MiddlewareHandler<AppEnv> = async (c, next) => {
  const request = readReplayKey(c, c.get("user"));
  if (!request) return next();
  const { key, userId, secret } = request;
  const db = c.get("db");
  const body = await c.req.raw.clone().text();
  const { search } = new URL(c.req.url);
  const requestHash = await sha256Hex(`${c.req.method}\n${c.req.path}${search}\n${body}`);
  const where = and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key));

  const [found] = await db.select().from(idempotencyKeys).where(where).limit(1);
  if (found && Date.now() - found.createdAt.getTime() > IDEMPOTENCY_TTL_MS) {
    await db.delete(idempotencyKeys).where(where);
  } else if (found) {
    return replayResponse(found, requestHash, secret);
  }
  // Claim the key. A parallel request with the same key loses the insert and gets 409.
  const claimed = await db
    .insert(idempotencyKeys)
    .values({ userId, key, method: c.req.method, path: c.req.path, requestHash })
    .onConflictDoNothing()
    .returning({ key: idempotencyKeys.key });
  if (claimed.length === 0) throw pendingRequest();
  await next();

  const res = c.res;
  if (res.status >= 200 && res.status < REDIRECT_STATUS) {
    const text = await res.clone().text();
    await db
      .update(idempotencyKeys)
      .set({
        status: res.status,
        contentType: res.headers.get("content-type"),
        responseCipher: await encryptText(secret, text),
      })
      .where(where);
  } else {
    // Failed requests are not remembered: fix the request and send it again with the same key.
    await db.delete(idempotencyKeys).where(where);
  }
  // Housekeeping now and then: drop records past their 24 hours.
  if (Math.random() < PRUNE_PROBABILITY) {
    const cutoff = new Date(Date.now() - IDEMPOTENCY_TTL_MS);
    await db
      .delete(idempotencyKeys)
      .where(lt(idempotencyKeys.createdAt, cutoff))
      .catch(logFailure("idempotency.prune"));
  }
};
