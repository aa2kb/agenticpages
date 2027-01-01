import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { apiKeys, apps } from "../../db/schema";
import type { ApiKey } from "../../db/schema";
import type { Db } from "../helpers/db";
import { badRequest, notFound } from "../helpers/errors";
import { sha256Hex } from "../helpers/hash";
import { newId, randomSecret } from "../helpers/ids";
import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { OkSchema, OptionalPageQuery, PageMetaSchema, pageOf } from "../helpers/schemas";
import { API_KEY_PREFIX } from "../middleware/auth";
import { whileActive } from "../services/account-access";
import type { AppEnv } from "../types";

export const MAX_KEYS_PER_USER = 50;

export const ApiKeySchema = z
  .object({
    id: z.string().openapi({ example: "ak_a1b2c3d4e5f6g7h8" }),
    name: z.string(),
    prefix: z.string().openapi({ example: "ap_a1b2c3d4" }),
    kind: z.enum(["user", "app", "device"]),
    appName: z.string().nullable(),
    lastUsedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("ApiKey");

export const keyView = (
  k: ApiKey,
  appName: string | null = null,
): {
  id: string;
  name: string;
  prefix: string;
  kind: "app" | "user" | "device";
  appName: string | null;
  lastUsedAt: string | null;
  createdAt: string;
} => ({
  id: k.id,
  name: k.name,
  prefix: k.keyPrefix,
  kind: k.kind,
  appName,
  lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
  createdAt: k.createdAt.toISOString(),
});

/** Creates a key and returns it with its secret (shown once). Adds to existing keys, never replaces them. */
export async function issueKey(
  db: Db,
  userId: string,
  name: string,
  kind: ApiKey["kind"],
  appRowId: string | null = null,
) {
  return whileActive(db, userId, async (db) => {
    const [{ n } = { n: 0 }] = await db
      .select({ n: sql<number>`count(*)` })
      .from(apiKeys)
      .where(and(eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)));
    if (n >= MAX_KEYS_PER_USER) {
      throw badRequest(
        `You can have up to ${MAX_KEYS_PER_USER} API keys. Revoke one first`,
        "key_limit",
      );
    }
    const secret = `${API_KEY_PREFIX}${randomSecret(24)}`;
    const [row] = await db
      .insert(apiKeys)
      .values({
        id: newId("ak"),
        userId,
        name,
        keyHash: await sha256Hex(secret),
        keyPrefix: secret.slice(0, 11),
        kind,
        appRowId,
      })
      .returning();
    return { secret, row: row! };
  });
}

const create = defineOp({
  method: "post",
  path: "/api/api-keys",
  operationId: "createApiKey",
  summary: "Create an API key",
  description:
    "The key is shown once. You can have many keys; creating one never changes the others.",
  tags: ["API keys"],
  access: "user",
  cli: "keys create",
  cliExample: 'agenticpages keys create "my laptop"',
  request: {
    body: jsonBody(
      z.object({ name: z.string().trim().min(1).max(80).openapi({ example: "my laptop" }) }),
    ),
  },
  responses: {
    201: jsonResponse(
      z.object({
        apiKey: z.string().openapi({ example: "ap_xxxxxxxxxxxxxxxx" }),
        key: ApiKeySchema,
      }),
      "Created",
    ),
  },
});

const list = defineOp({
  method: "get",
  path: "/api/api-keys",
  operationId: "listApiKeys",
  summary: "List your API keys",
  tags: ["API keys"],
  access: "user",
  cli: "keys list",
  request: { query: OptionalPageQuery },
  responses: { 200: jsonResponse(z.object({ keys: z.array(ApiKeySchema), page: PageMetaSchema })) },
});

const revoke = defineOp({
  method: "delete",
  path: "/api/api-keys/{id}",
  operationId: "revokeApiKey",
  summary: "Revoke an API key",
  tags: ["API keys"],
  access: "user",
  cli: "keys revoke",
  cliExample: "agenticpages keys revoke ak_a1b2c3d4e5f6g7h8",
  request: { params: z.object({ id: idParam("id", "ak_a1b2c3d4e5f6g7h8") }) },
  responses: { 200: jsonResponse(OkSchema) },
});

export function registerKeys(api: OpenAPIHono<AppEnv>): void {
  api.openapi(create, async (c) => {
    const { name } = c.req.valid("json");
    const { secret, row } = await issueKey(c.get("db"), c.get("user").id, name, "user");
    return c.json({ apiKey: secret, key: keyView(row) }, 201);
  });

  api.openapi(list, async (c) => {
    const rows = await c
      .get("db")
      .select({ key: apiKeys, appName: apps.name })
      .from(apiKeys)
      .leftJoin(apps, eq(apps.id, apiKeys.appRowId))
      .where(and(eq(apiKeys.userId, c.get("user").id), isNull(apiKeys.revokedAt)))
      .orderBy(desc(apiKeys.createdAt));
    const { items, page } = pageOf(rows, c.req.valid("query"));
    return c.json({ keys: items.map((r) => keyView(r.key, r.appName)), page }, 200);
  });

  api.openapi(revoke, async (c) => {
    const { id } = c.req.valid("param");
    const res = await c
      .get("db")
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(
        and(eq(apiKeys.id, id), eq(apiKeys.userId, c.get("user").id), isNull(apiKeys.revokedAt)),
      )
      .returning({ id: apiKeys.id });
    if (res.length === 0) throw notFound("No such API key");
    return c.json({ ok: true as const }, 200);
  });
}
