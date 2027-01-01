import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, desc, eq, isNull } from "drizzle-orm";

import { apiKeys, apps } from "../../db/schema";
import { notFound } from "../helpers/errors";
import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { OkSchema, OptionalPageQuery, PageMetaSchema, pageOf } from "../helpers/schemas";
import type { AppEnv } from "../types";
import { issueKey } from "./issue-key";
import { keyView } from "./key-view";

export { keyView } from "./key-view";
export { issueKey, MAX_KEYS_PER_USER } from "./issue-key";
const NAME_LIMIT = 80;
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
      z.object({
        name: z.string().trim().min(1).max(NAME_LIMIT).openapi({ example: "my laptop" }),
      }),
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

/** Register API key creation, listing and revocation for the signed-in account. */

export function registerKeys(api: OpenAPIHono<AppEnv>): void {
  api.openapi(create, async (c) => {
    const { name } = c.req.valid("json");
    const { secret, row } = await issueKey(c.get("db"), c.get("user").id, { name, kind: "user" });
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
