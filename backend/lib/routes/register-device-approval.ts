import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";

import { deviceSessions } from "../../db/schema";
import { HttpError, badRequest, notFound } from "../helpers/errors";
import { encryptText } from "../helpers/hash";
import { defineOp, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { limits, limitRequest } from "../helpers/ratelimit";
import { OkSchema } from "../helpers/schemas";
import { whileActive } from "../services/account-access";
import type { AppEnv } from "../types";
import { issueKey } from "./keys";

const normalizeUserCode = (input: string): string =>
  input
    .toUpperCase()
    .replaceAll(/[^A-Z0-9]/g, "")
    .replace(/^(.{4})(.{4})$/, "$1-$2");

const deviceLookup = defineOp({
  method: "get",
  path: "/api/connect/device/lookup",
  operationId: "lookupDeviceConnect",
  summary: "See who is asking to connect",
  tags: ["Connect"],
  access: "user",
  cli: "connect device show",
  cliExample: "agenticpages connect device show BCDF-GH23",
  request: { query: z.object({ userCode: z.string().min(4).max(32) }) },
  responses: {
    200: jsonResponse(
      z.object({
        clientName: z.string(),
        userCode: z.string(),
        status: z.string(),
        expiresAt: z.iso.datetime(),
      }),
    ),
  },
});

const deviceApprove = defineOp({
  method: "post",
  path: "/api/connect/device/approve",
  operationId: "approveDeviceConnect",
  summary: "Approve or deny a device request",
  tags: ["Connect"],
  access: "user",
  cli: "connect device approve",
  cliExample: "agenticpages connect device approve BCDF-GH23",
  request: {
    body: jsonBody(
      z.object({ userCode: z.string().min(4).max(32), approve: z.boolean().default(true) }),
    ),
  },
  responses: { 200: jsonResponse(OkSchema) },
});

function registerDeviceDecision(api: OpenAPIHono<AppEnv>): void {
  api.openapi(deviceApprove, async (c) => {
    const db = c.get("db");
    const user = c.get("user");
    const { userCode: raw, approve } = c.req.valid("json");
    await limitRequest(c, `device-approve:${user.id}`, limits.approve);
    const [session] = await db
      .select()
      .from(deviceSessions)
      .where(eq(deviceSessions.userCode, normalizeUserCode(raw)))
      .limit(1);
    if (!session || session.expiresAt.getTime() < Date.now() || session.status !== "pending") {
      throw notFound("This code is not valid or has expired");
    }
    if (!approve) {
      await db
        .update(deviceSessions)
        .set({ status: "denied" })
        .where(eq(deviceSessions.id, session.id));
      return c.json({ ok: true as const }, 200);
    }
    if (!c.env.TOKEN_ENCRYPTION_KEY) {
      throw new HttpError(
        503,
        "not_configured",
        "Connecting tools isn't configured on this server",
      );
    }
    const encryptionKey = c.env.TOKEN_ENCRYPTION_KEY;
    await whileActive(db, user.id, async (connection) => {
      const { secret } = await issueKey(connection, user.id, {
        name: session.clientName,
        kind: "device",
      });
      const [updated] = await connection
        .update(deviceSessions)
        .set({
          status: "approved",
          userId: user.id,
          keyCipher: await encryptText(encryptionKey, secret),
        })
        .where(and(eq(deviceSessions.id, session.id), eq(deviceSessions.status, "pending")))
        .returning({ id: deviceSessions.id });
      if (!updated) throw badRequest("This request was already answered", "already_answered");
    });
    return c.json({ ok: true as const }, 200);
  });
}

/** Register signed-in device code lookup and approval. */
export function registerDeviceApproval(api: OpenAPIHono<AppEnv>): void {
  api.openapi(deviceLookup, async (c) => {
    await limitRequest(c, `device-lookup:${c.get("user").id}`, limits.lookup);
    const code = normalizeUserCode(c.req.valid("query").userCode);
    const [session] = await c
      .get("db")
      .select()
      .from(deviceSessions)
      .where(eq(deviceSessions.userCode, code))
      .limit(1);
    if (!session || session.expiresAt.getTime() < Date.now()) {
      throw notFound("This code is not valid or has expired");
    }
    return c.json(
      {
        clientName: session.clientName,
        userCode: session.userCode,
        status: session.status,
        expiresAt: session.expiresAt.toISOString(),
      },
      200,
    );
  });

  registerDeviceDecision(api);
}
