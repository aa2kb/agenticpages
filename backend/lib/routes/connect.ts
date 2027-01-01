import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { apiKeys, apps } from "../../db/schema";
import { notFound } from "../helpers/errors";
import { defineOp, idParam, jsonResponse, z } from "../helpers/openapi";
import { OkSchema, OptionalPageQuery, PageMetaSchema, pageOf } from "../helpers/schemas";
import type { AppEnv } from "../types";
import { ApiKeySchema, keyView } from "./keys";
import { registerAppAuthorization } from "./register-app-authorization";
import { registerDeviceApproval } from "./register-device-approval";
import { registerDeviceStart } from "./register-device-start";

const Connection = ApiKeySchema.openapi("Connection");

const listConnections = defineOp({
  method: "get",
  path: "/api/connect/connections",
  operationId: "listConnections",
  summary: "List connected apps and tools",
  tags: ["Connect"],
  access: "user",
  cli: "connect list",
  request: { query: OptionalPageQuery },
  responses: {
    200: jsonResponse(z.object({ connections: z.array(Connection), page: PageMetaSchema })),
  },
});

const removeConnection = defineOp({
  method: "delete",
  path: "/api/connect/connections/{id}",
  operationId: "removeConnection",
  summary: "Disconnect an app or tool",
  description: "Revokes the key that connection uses.",
  tags: ["Connect"],
  access: "user",
  cli: "connect remove",
  cliExample: "agenticpages connect remove ak_a1b2c3d4e5f6g7h8",
  request: { params: z.object({ id: idParam("id", "ak_a1b2c3d4e5f6g7h8") }) },
  responses: { 200: jsonResponse(OkSchema) },
});

/** Register app and device authorization before listing or revoking existing connections. */

export function registerConnect(api: OpenAPIHono<AppEnv>): void {
  registerAppAuthorization(api);
  registerDeviceStart(api);
  registerDeviceApproval(api);
  api.openapi(listConnections, async (c) => {
    const rows = await c
      .get("db")
      .select({ key: apiKeys, appName: apps.name })
      .from(apiKeys)
      .leftJoin(apps, eq(apps.id, apiKeys.appRowId))
      .where(
        and(
          eq(apiKeys.userId, c.get("user").id),
          isNull(apiKeys.revokedAt),
          inArray(apiKeys.kind, ["app", "device"]),
        ),
      )
      .orderBy(desc(apiKeys.createdAt));
    const { items, page } = pageOf(rows, c.req.valid("query"));
    return c.json({ connections: items.map((r) => keyView(r.key, r.appName)), page }, 200);
  });

  api.openapi(removeConnection, async (c) => {
    const res = await c
      .get("db")
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(apiKeys.id, c.req.valid("param").id),
          eq(apiKeys.userId, c.get("user").id),
          isNull(apiKeys.revokedAt),
          inArray(apiKeys.kind, ["app", "device"]),
        ),
      )
      .returning({ id: apiKeys.id });
    if (res.length === 0) throw notFound("No such connection");
    return c.json({ ok: true as const }, 200);
  });
}
