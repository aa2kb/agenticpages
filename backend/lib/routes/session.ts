import { disableAccount } from "../services/account-access";
import { verifyToken, createClerkClient } from "@clerk/backend";
import { eq } from "drizzle-orm";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { sessions } from "../../db/schema";
import { defineOp, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { HttpError, badRequest, unauthorized } from "../helpers/errors";
import { randomSecret } from "../helpers/ids";
import { sha256Hex } from "../helpers/hash";
import { clientIp, limitRequest } from "../helpers/ratelimit";
import { OkSchema, UserSchema } from "../helpers/schemas";
import { sessionCookieName } from "../middleware/auth";
import { upsertUser, userView } from "../services/users";
import type { AppEnv } from "../types";

const SESSION_DAYS = 90;

const exchange = defineOp({
  method: "post",
  path: "/api/session/exchange",
  operationId: "exchangeSession",
  summary: "Sign in to the console",
  description: "Trades a Clerk session token for the console's own host-only session cookie. Used by the sign-in page only.",
  tags: ["Account"],
  access: "public",
  noCli: "Browser sign-in. The CLI signs in with `agenticpages login` (device flow) or an API key.",
  request: { body: jsonBody(z.object({ token: z.string().min(10).max(8192) })) },
  responses: { 200: jsonResponse(z.object({ user: UserSchema })) },
});

const logout = defineOp({
  method: "post",
  path: "/api/session/logout",
  operationId: "logout",
  summary: "Sign out of the console",
  tags: ["Account"],
  access: "public",
  noCli: "Browser sign-out. `agenticpages logout` forgets the stored API key on this machine.",
  responses: { 200: jsonResponse(OkSchema) },
});

const status = defineOp({
  method: "get",
  path: "/api/session/status",
  operationId: "getSessionStatus",
  summary: "Is this browser signed in to the console",
  description:
    "Answers only whether the browser holds a valid console session on the app host, so the landing page can link straight to the console. Read-only and never cached; it does not extend the session. Only the landing page origin may read it with credentials (docs/decisions/auth-session.md).",
  tags: ["Account"],
  access: "public",
  noCli: "Browser only, for the landing page's console link. The CLI checks its sign-in with `agenticpages whoami`.",
  responses: { 200: jsonResponse(z.object({ signedIn: z.boolean() })) },
});

const me = defineOp({
  method: "get",
  path: "/api/me",
  operationId: "getMe",
  summary: "Who am I",
  tags: ["Account"],
  access: "user",
  cli: "whoami",
  cliExample: "agenticpages whoami",
  responses: { 200: jsonResponse(z.object({ user: UserSchema, via: z.enum(["session", "api_key"]) })) },
});

export function registerSession(api: OpenAPIHono<AppEnv>) {
  api.openapi(exchange, async (c) => {
    const { token } = c.req.valid("json");
    const db = c.get("db");
    await limitRequest(c, `exchange:${clientIp(c)}`, 30, 10 * 60_000);
    if (!c.env.CLERK_SECRET_KEY) throw new HttpError(503, "auth_not_configured", "Sign-in isn't configured on this server");
    const parties = c.env.CLERK_AUTHORIZED_PARTIES?.split(",").map((s) => s.trim()).filter(Boolean);
    let clerkId: string;
    try {
      const payload = await verifyToken(token, { secretKey: c.env.CLERK_SECRET_KEY, ...(parties?.length ? { authorizedParties: parties } : {}) });
      clerkId = payload.sub;
    } catch {
      throw unauthorized("Your sign-in expired. Sign in again");
    }
    const clerk = createClerkClient({ secretKey: c.env.CLERK_SECRET_KEY });
    const cu = await clerk.users.getUser(clerkId);
    if (cu.banned) {
      await disableAccount(db, clerkId, "banned");
      throw unauthorized("This account cannot sign in");
    }
    const email = cu.emailAddresses.find((e) => e.id === cu.primaryEmailAddressId)?.emailAddress ?? cu.emailAddresses[0]?.emailAddress;
    if (!email) throw badRequest("Your account has no email address", "no_email");
    const user = await upsertUser(db, c.env, { clerkId, email, firstName: cu.firstName, lastName: cu.lastName, imageUrl: cu.imageUrl });
    if (user.deleted) throw unauthorized("This account cannot sign in");
    const value = randomSecret(32);
    await db.insert(sessions).values({ id: await sha256Hex(value), userId: user.id, expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000) });
    setCookie(c, sessionCookieName(c.env.APP_URL), value, {
      httpOnly: true,
      secure: c.env.APP_URL.startsWith("https:"),
      sameSite: "Lax",
      path: "/",
      maxAge: SESSION_DAYS * 86_400,
    });
    return c.json({ user: userView(user) }, 200);
  });

  api.openapi(logout, async (c) => {
    const name = sessionCookieName(c.env.APP_URL);
    const value = getCookie(c, name);
    if (value) await c.get("db").delete(sessions).where(eq(sessions.id, await sha256Hex(value)));
    deleteCookie(c, name, { path: "/", secure: c.env.APP_URL.startsWith("https:") });
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(status, (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ signedIn: c.get("via") === "session" }, 200);
  });

  api.openapi(me, (c) => c.json({ user: userView(c.get("user")), via: c.get("via") }, 200));
}
