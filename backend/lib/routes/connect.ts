import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { apiKeys, apps, connectCodes, deviceSessions, users } from "../../db/schema";
import { HttpError, badRequest, notFound } from "../helpers/errors";
import { decryptText, encryptText, sha256Hex, timingSafeEqual } from "../helpers/hash";
import { newId, randomSecret } from "../helpers/ids";
import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { limits, clientIp, limitRequest, rateLimit } from "../helpers/ratelimit";
import { OkSchema, OptionalPageQuery, PageMetaSchema, pageOf } from "../helpers/schemas";
import { hasAccountAccess, whileActive } from "../services/account-access";
import type { AppEnv } from "../types";
import { ApiKeySchema, issueKey, keyView } from "./keys";

const CODE_MINUTES = 5;
const DEVICE_MINUTES = 10;
const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ23456789";

const userCode = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = Array.from(bytes, (b) => USER_CODE_ALPHABET[b % USER_CODE_ALPHABET.length]).join(
    "",
  );
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
};
const normalizeUserCode = (v: string) =>
  v
    .toUpperCase()
    .replaceAll(/[^A-Z0-9]/g, "")
    .replace(/^(.{4})(.{4})$/, "$1-$2");

const AppInfo = z
  .object({ name: z.string(), appId: z.string(), callbackUrl: z.url() })
  .openapi("ConnectAppInfo");
const err = (code: string, message: string, status: 400 | 401 | 404 | 410 = 400) =>
  new HttpError(status, code, message);

const appInfo = defineOp({
  method: "get",
  path: "/api/connect/app-info",
  operationId: "getConnectAppInfo",
  summary: "Look up a registered app",
  description: "Used by the consent screen to show which app asks for access.",
  tags: ["Connect"],
  access: "public",
  cli: "connect app-info",
  cliExample: "agenticpages connect app-info app_example",
  request: { query: z.object({ app_id: z.string().min(1).max(64) }) },
  responses: { 200: jsonResponse(AppInfo) },
});

const authorizeRedirect = defineOp({
  method: "get",
  path: "/api/connect/authorize",
  operationId: "startConnectAuthorize",
  summary: "Start connecting an app (browser redirect)",
  description: "Redirects to the consent screen in the console.",
  tags: ["Connect"],
  access: "public",
  noCli:
    "Browser redirect to the consent screen. `agenticpages connect authorize` does the approval itself.",
  request: { query: z.object({ app_id: z.string().min(1).max(64) }) },
  responses: { 302: { description: "Redirect to the console consent screen" } },
});

const authorize = defineOp({
  method: "post",
  path: "/api/connect/authorize",
  operationId: "authorizeConnect",
  summary: "Approve an app and get a one-time code",
  description: "The code is valid for 5 minutes and can be exchanged once with the app secret.",
  tags: ["Connect"],
  access: "user",
  cli: "connect authorize",
  cliExample: "agenticpages connect authorize app_example",
  request: { body: jsonBody(z.object({ appId: z.string().min(1).max(64) })) },
  responses: {
    200: jsonResponse(
      z.object({ code: z.string(), callbackUrl: z.string(), redirectUrl: z.string() }),
    ),
  },
});

const exchange = defineOp({
  method: "post",
  path: "/api/connect/exchange",
  operationId: "exchangeConnectCode",
  summary: "Trade a code for an API key",
  description:
    "Called by the app's server with its app secret. Adds a new key; the user's other keys are not touched.",
  tags: ["Connect"],
  access: "public",
  cli: "connect exchange",
  cliExample: "agenticpages connect exchange --app-id app_example --app-secret $SECRET --code CODE",
  request: {
    body: jsonBody(
      z.object({
        appId: z.string().min(1).max(64),
        appSecret: z.string().min(1).max(128),
        code: z.string().min(1).max(128),
      }),
    ),
  },
  responses: {
    200: jsonResponse(
      z.object({ apiKey: z.string(), user: z.object({ id: z.string(), email: z.string() }) }),
    ),
  },
});

const deviceStart = defineOp({
  method: "post",
  path: "/api/connect/device",
  operationId: "startDeviceConnect",
  summary: "Start the device flow for an agent tool",
  description:
    "The tool shows `userCode` and `verificationUri` to the user, then polls `/api/connect/device/poll`.",
  tags: ["Connect"],
  access: "public",
  cli: "login",
  cliExample: "agenticpages login",
  request: {
    body: jsonBody(
      z.object({ clientName: z.string().trim().min(1).max(60).default("agent tool") }),
      "optional",
    ),
  },
  responses: {
    200: jsonResponse(
      z.object({
        deviceCode: z.string(),
        userCode: z.string().openapi({ example: "BCDF-GH23" }),
        verificationUri: z.string(),
        verificationUriComplete: z.string(),
        expiresIn: z.number(),
        interval: z.number(),
      }),
    ),
  },
});

const devicePoll = defineOp({
  method: "post",
  path: "/api/connect/device/poll",
  operationId: "pollDeviceConnect",
  summary: "Poll the device flow",
  description: "Returns `pending` until the user approves, then the API key once.",
  tags: ["Connect"],
  access: "public",
  cli: "login",
  cliExample: "agenticpages login",
  request: { body: jsonBody(z.object({ deviceCode: z.string().min(1).max(128) })) },
  responses: {
    200: jsonResponse(
      z.object({
        status: z.enum(["pending", "approved", "denied", "expired"]),
        apiKey: z.string().optional(),
        user: z.object({ email: z.string() }).optional(),
      }),
    ),
  },
});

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

async function findApp(db: AppEnv["Variables"]["db"], appId: string) {
  const [app] = await db.select().from(apps).where(eq(apps.appId, appId)).limit(1);
  return app;
}

export function registerConnect(api: OpenAPIHono<AppEnv>): void {
  api.openapi(appInfo, async (c) => {
    const app = await findApp(c.get("db"), c.req.valid("query").app_id);
    if (!app) throw notFound("Unknown app");
    return c.json({ name: app.name, appId: app.appId, callbackUrl: app.callbackUrl }, 200);
  });

  api.openapi(authorizeRedirect, async (c) => {
    const appId = c.req.valid("query").app_id;
    return c.redirect(
      `${c.env.APP_URL}/connect/authorize?app_id=${encodeURIComponent(appId)}`,
      302,
    );
  });

  api.openapi(authorize, async (c) => {
    const db = c.get("db");
    const app = await findApp(db, c.req.valid("json").appId);
    if (!app) throw notFound("Unknown app");
    const code = randomSecret(24);
    await whileActive(db, c.get("user").id, async (db) => {
      await db.insert(connectCodes).values({
        id: newId("cc"),
        codeHash: await sha256Hex(code),
        appRowId: app.id,
        userId: c.get("user").id,
        expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
      });
    });
    const redirect = new URL(app.callbackUrl);
    redirect.searchParams.set("code", code);
    return c.json({ code, callbackUrl: app.callbackUrl, redirectUrl: redirect.toString() }, 200);
  });

  api.openapi(exchange, async (c) => {
    const db = c.get("db");
    const { appId, appSecret, code } = c.req.valid("json");
    await limitRequest(c, `connect-exchange-ip:${clientIp(c)}`, limits.exchangeIp);
    await rateLimit(db, `connect-exchange:${appId}`, limits.exchangeApp);
    const app = await findApp(db, appId);
    if (!app || !timingSafeEqual(await sha256Hex(appSecret), app.appSecretHash)) {
      throw err("invalid_app_credentials", "App id or secret is wrong", 401);
    }
    const hash = await sha256Hex(code);
    // Claim the code in one statement so it can only be used once.
    const [claimed] = await db
      .update(connectCodes)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(connectCodes.codeHash, hash),
          eq(connectCodes.appRowId, app.id),
          isNull(connectCodes.usedAt),
        ),
      )
      .returning();
    if (!claimed || claimed.expiresAt.getTime() < Date.now()) {
      throw err("invalid_code", "This code is not valid or has expired");
    }
    const [user] = await db.select().from(users).where(eq(users.id, claimed.userId)).limit(1);
    if (!user || !hasAccountAccess(user)) {
      throw err("invalid_code", "This code is not valid or has expired");
    }
    const { secret } = await issueKey(db, user.id, app.name, "app", app.id);
    return c.json({ apiKey: secret, user: { id: user.id, email: user.email } }, 200);
  });

  api.openapi(deviceStart, async (c) => {
    const db = c.get("db");
    await limitRequest(c, `device-start:${clientIp(c)}`, limits.start);
    const body = c.req.valid("json") ?? { clientName: "agent tool" };
    const deviceCode = randomSecret(32);
    const code = userCode();
    await db.insert(deviceSessions).values({
      id: newId("ds"),
      deviceCodeHash: await sha256Hex(deviceCode),
      userCode: code,
      clientName: body.clientName,
      expiresAt: new Date(Date.now() + DEVICE_MINUTES * 60_000),
    });
    const uri = `${c.env.APP_URL}/connect/device`;
    return c.json(
      {
        deviceCode,
        userCode: code,
        verificationUri: uri,
        verificationUriComplete: `${uri}?code=${code}`,
        expiresIn: DEVICE_MINUTES * 60,
        interval: 3,
      },
      200,
    );
  });

  api.openapi(devicePoll, async (c) => {
    const db = c.get("db");
    const { deviceCode } = c.req.valid("json");
    const hash = await sha256Hex(deviceCode);
    await rateLimit(db, `device-poll-ip:${clientIp(c)}`, limits.pollIp);
    await limitRequest(c, `device-poll:${hash}`, limits.poll);
    const [session] = await db
      .select()
      .from(deviceSessions)
      .where(eq(deviceSessions.deviceCodeHash, hash))
      .limit(1);
    if (!session || session.expiresAt.getTime() < Date.now() || session.status === "claimed") {
      return c.json({ status: "expired" as const }, 200);
    }
    if (session.status === "pending") return c.json({ status: "pending" as const }, 200);
    if (session.status === "denied") return c.json({ status: "denied" as const }, 200);
    // Approved: hand the key over once.
    const [claimed] = await db
      .update(deviceSessions)
      .set({ status: "claimed", keyCipher: null })
      .where(and(eq(deviceSessions.id, session.id), eq(deviceSessions.status, "approved")))
      .returning({ id: deviceSessions.id });
    if (!claimed || !session.keyCipher || !c.env.TOKEN_ENCRYPTION_KEY) {
      return c.json({ status: "expired" as const }, 200);
    }
    const apiKey = await decryptText(c.env.TOKEN_ENCRYPTION_KEY, session.keyCipher);
    const [user] = session.userId
      ? await db.select().from(users).where(eq(users.id, session.userId)).limit(1)
      : [];
    if (!user || !hasAccountAccess(user)) return c.json({ status: "denied" as const }, 200);
    return c.json({ status: "approved" as const, apiKey, user: { email: user.email } }, 200);
  });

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
    await whileActive(db, user.id, async (db) => {
      const { secret } = await issueKey(db, user.id, session.clientName, "device");
      const [updated] = await db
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
