import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, isNull, count, desc, eq, like, or } from "drizzle-orm";

import { apiKeys, apps, users } from "../../db/schema";
import type { App } from "../../db/schema";
import { badRequest, notFound } from "../helpers/errors";
import { sha256Hex } from "../helpers/hash";
import { newId, randomId, randomSecret } from "../helpers/ids";
import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import {
  OkSchema,
  OptionalPageQuery,
  PageMetaSchema,
  PageQuery,
  UserSchema,
  pageMeta,
  pageOf,
} from "../helpers/schemas";
import { requireAdmin } from "../middleware/auth";
import { userView } from "../services/users";
import type { AppEnv } from "../types";

const AppSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    appId: z.string(),
    callbackUrl: z.url(),
    createdAt: z.iso.datetime(),
  })
  .openapi("RegisteredApp");
const appView = (a: App) => ({
  id: a.id,
  name: a.name,
  appId: a.appId,
  callbackUrl: a.callbackUrl,
  createdAt: a.createdAt.toISOString(),
});

/** https only, except localhost for development. */
const callbackUrl = z
  .string()
  .max(2048)
  .check(z.url())
  .refine((u) => {
    const url = new URL(u);
    return (
      url.protocol === "https:" ||
      (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))
    );
  }, "Use an https address (http is allowed for localhost only)");

const newCredentials = async () => {
  const appSecret = `aps_${randomSecret(24)}`;
  return { appId: `app_${randomId(12)}`, appSecret, appSecretHash: await sha256Hex(appSecret) };
};

const listApps = defineOp({
  method: "get",
  path: "/api/apps",
  operationId: "listApps",
  summary: "List registered apps",
  tags: ["Admin"],
  access: "admin",
  cli: "apps list",
  request: { query: OptionalPageQuery },
  responses: { 200: jsonResponse(z.object({ apps: z.array(AppSchema), page: PageMetaSchema })) },
});
const createApp = defineOp({
  method: "post",
  path: "/api/apps",
  operationId: "createApp",
  summary: "Register an app",
  description: "The app secret is shown once.",
  tags: ["Admin"],
  access: "admin",
  cli: "apps create",
  cliExample: "agenticpages apps create --name 'My tool' --callback https://example.com/callback",
  request: { body: jsonBody(z.object({ name: z.string().trim().min(1).max(80), callbackUrl })) },
  responses: { 201: jsonResponse(z.object({ app: AppSchema, appSecret: z.string() }), "Created") },
});
const updateApp = defineOp({
  method: "patch",
  path: "/api/apps/{id}",
  operationId: "updateApp",
  summary: "Update an app",
  tags: ["Admin"],
  access: "admin",
  cli: "apps update",
  cliExample: "agenticpages apps update ap_xxx --name 'New name'",
  request: {
    params: z.object({ id: idParam("id", "ap_a1b2c3d4e5f6g7h8") }),
    body: jsonBody(
      z.object({
        name: z.string().trim().min(1).max(80).optional(),
        callbackUrl: callbackUrl.optional(),
      }),
    ),
  },
  responses: { 200: jsonResponse(z.object({ app: AppSchema })) },
});
const deleteApp = defineOp({
  method: "delete",
  path: "/api/apps/{id}",
  operationId: "deleteApp",
  summary: "Delete an app",
  description: "Also revokes the keys it issued.",
  tags: ["Admin"],
  access: "admin",
  cli: "apps delete",
  request: { params: z.object({ id: idParam("id", "ap_a1b2c3d4e5f6g7h8") }) },
  responses: { 200: jsonResponse(OkSchema) },
});
const resetApp = defineOp({
  method: "post",
  path: "/api/apps/{id}/reset-credentials",
  operationId: "resetAppCredentials",
  summary: "Reset an app's id and secret",
  tags: ["Admin"],
  access: "admin",
  cli: "apps reset",
  request: { params: z.object({ id: idParam("id", "ap_a1b2c3d4e5f6g7h8") }) },
  responses: { 200: jsonResponse(z.object({ app: AppSchema, appSecret: z.string() })) },
});
const listUsers = defineOp({
  method: "get",
  path: "/api/users",
  operationId: "listUsers",
  summary: "List users",
  tags: ["Admin"],
  access: "admin",
  cli: "users list",
  cliExample: "agenticpages users list --search ann",
  request: { query: PageQuery.extend({ search: z.string().trim().max(100).optional() }) },
  responses: { 200: jsonResponse(z.object({ users: z.array(UserSchema), page: PageMetaSchema })) },
});
const setAdmin = defineOp({
  method: "patch",
  path: "/api/users/{id}/admin",
  operationId: "setUserAdmin",
  summary: "Make someone an admin or not",
  tags: ["Admin"],
  access: "admin",
  cli: "users admin",
  cliExample: "agenticpages users admin us_xxx --on",
  request: {
    params: z.object({ id: idParam("id", "us_a1b2c3d4e5f6g7h8") }),
    body: jsonBody(z.object({ isAdmin: z.boolean() })),
  },
  responses: { 200: jsonResponse(z.object({ user: UserSchema })) },
});

export function registerAdmin(api: OpenAPIHono<AppEnv>): void {
  api.use("/api/apps", requireAdmin);
  api.use("/api/apps/*", requireAdmin);
  api.use("/api/users", requireAdmin);
  api.use("/api/users/*", requireAdmin);

  api.openapi(listApps, async (c) => {
    const { items, page } = pageOf(
      await c.get("db").select().from(apps).orderBy(desc(apps.createdAt)),
      c.req.valid("query"),
    );
    return c.json({ apps: items.map(appView), page }, 200);
  });

  api.openapi(createApp, async (c) => {
    const body = c.req.valid("json");
    const creds = await newCredentials();
    const [row] = await c
      .get("db")
      .insert(apps)
      .values({
        id: newId("ap"),
        name: body.name,
        appId: creds.appId,
        appSecretHash: creds.appSecretHash,
        callbackUrl: body.callbackUrl,
      })
      .returning();
    return c.json({ app: appView(row!), appSecret: creds.appSecret }, 201);
  });

  api.openapi(updateApp, async (c) => {
    const body = c.req.valid("json");
    if (!body.name && !body.callbackUrl) throw badRequest("Send a name or a callback URL");
    const [row] = await c
      .get("db")
      .update(apps)
      .set({
        ...(body.name ? { name: body.name } : {}),
        ...(body.callbackUrl ? { callbackUrl: body.callbackUrl } : {}),
      })
      .where(eq(apps.id, c.req.valid("param").id))
      .returning();
    if (!row) throw notFound("No such app");
    return c.json({ app: appView(row) }, 200);
  });

  api.openapi(deleteApp, async (c) => {
    const db = c.get("db");
    const id = c.req.valid("param").id;
    await db.update(apiKeys).set({ revokedAt: new Date() }).where(eq(apiKeys.appRowId, id));
    const res = await db.delete(apps).where(eq(apps.id, id)).returning({ id: apps.id });
    if (res.length === 0) throw notFound("No such app");
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(resetApp, async (c) => {
    const creds = await newCredentials();
    const [row] = await c
      .get("db")
      .update(apps)
      .set({ appId: creds.appId, appSecretHash: creds.appSecretHash })
      .where(eq(apps.id, c.req.valid("param").id))
      .returning();
    if (!row) throw notFound("No such app");
    return c.json({ app: appView(row), appSecret: creds.appSecret }, 200);
  });

  api.openapi(listUsers, async (c) => {
    const { page, limit, search } = c.req.valid("query");
    const where = and(
      isNull(users.deletedAt),
      search
        ? or(
            like(users.email, `%${search.toLowerCase()}%`),
            like(users.firstName, `%${search}%`),
            like(users.lastName, `%${search}%`),
          )
        : undefined,
    );
    const db = c.get("db");
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(users).where(where);
    const rows = await db
      .select()
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt))
      .limit(limit)
      .offset((page - 1) * limit);
    return c.json({ users: rows.map(userView), page: pageMeta(n, page, limit) }, 200);
  });

  api.openapi(setAdmin, async (c) => {
    const { id } = c.req.valid("param");
    const { isAdmin } = c.req.valid("json");
    if (id === c.get("user").id && !isAdmin) {
      throw badRequest("You can't remove your own admin access", "cannot_demote_self");
    }
    const [row] = await c
      .get("db")
      .update(users)
      .set({ isAdmin })
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .returning();
    if (!row) throw notFound("No such user");
    return c.json({ user: userView(row) }, 200);
  });
}
