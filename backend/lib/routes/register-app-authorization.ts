import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, isNull } from "drizzle-orm";

import { apps, connectCodes, users } from "../../db/schema";
import type { App } from "../../db/schema";
import { HttpError, notFound } from "../helpers/errors";
import { sha256Hex, timingSafeEqual } from "../helpers/hash";
import { newId, randomSecret } from "../helpers/ids";
import { defineOp, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { limits, clientIp, limitRequest, rateLimit } from "../helpers/ratelimit";
import { hasAccountAccess, whileActive } from "../services/account-access";
import type { AppEnv } from "../types";
import { issueKey } from "./keys";

const CODE_MINUTES = 5;

const MINUTE_MS = 60_000;
const connectedUser = z.object({ id: z.string(), email: z.string() });
const AppInfo = z
  .object({ name: z.string(), appId: z.string(), callbackUrl: z.url() })
  .openapi("ConnectAppInfo");
const err = (code: string, message: string, status: 400 | 401 | 404 | 410 = 400): HttpError =>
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
    200: jsonResponse(z.object({ apiKey: z.string(), user: connectedUser })),
  },
});

async function findApp(db: AppEnv["Variables"]["db"], appId: string): Promise<App | undefined> {
  const [app] = await db.select().from(apps).where(eq(apps.appId, appId)).limit(1);
  return app;
}

function registerCredentialExchange(api: OpenAPIHono<AppEnv>): void {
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
    const { secret } = await issueKey(db, user.id, {
      name: app.name,
      kind: "app",
      appRowId: app.id,
    });
    return c.json({ apiKey: secret, user: { id: user.id, email: user.email } }, 200);
  });
}

/** Register third-party app lookup, authorization and the one-time code exchange. */
export function registerAppAuthorization(api: OpenAPIHono<AppEnv>): void {
  api.openapi(appInfo, async (c) => {
    const app = await findApp(c.get("db"), c.req.valid("query").app_id);
    if (!app) throw notFound("Unknown app");
    return c.json({ name: app.name, appId: app.appId, callbackUrl: app.callbackUrl }, 200);
  });

  api.openapi(authorizeRedirect, (c) => {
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
    await whileActive(db, c.get("user").id, async (client) => {
      await client.insert(connectCodes).values({
        id: newId("cc"),
        codeHash: await sha256Hex(code),
        appRowId: app.id,
        userId: c.get("user").id,
        expiresAt: new Date(Date.now() + CODE_MINUTES * MINUTE_MS),
      });
    });
    const redirect = new URL(app.callbackUrl);
    redirect.searchParams.set("code", code);
    return c.json({ code, callbackUrl: app.callbackUrl, redirectUrl: redirect.toString() }, 200);
  });

  registerCredentialExchange(api);
}
