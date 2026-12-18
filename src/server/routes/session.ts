import { verifyToken, createClerkClient } from "@clerk/backend";
import { eq } from "drizzle-orm";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { sessions } from "../../db/schema";
import { defineOp, jsonBody, jsonResponse, z } from "../lib/openapi";
import { HttpError, badRequest, unauthorized } from "../lib/errors";
import { randomSecret } from "../lib/ids";
import { sha256Hex } from "../lib/hash";
import { rateLimit } from "../lib/ratelimit";
import { OkSchema, UserSchema } from "../lib/schemas";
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
  request: { body: jsonBody(z.object({ token: z.string().min(10) })) },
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
    const ip = c.req.header("cf-connecting-ip") ?? "unknown";
    await rateLimit(db, `exchange:${ip}`, 30, 10 * 60_000);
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
    const email = cu.emailAddresses.find((e) => e.id === cu.primaryEmailAddressId)?.emailAddress ?? cu.emailAddresses[0]?.emailAddress;
    if (!email) throw badRequest("Your account has no email address", "no_email");
    const user = await upsertUser(db, c.env, { clerkId, email, firstName: cu.firstName, lastName: cu.lastName, imageUrl: cu.imageUrl });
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

  api.openapi(me, (c) => c.json({ user: userView(c.get("user")), via: c.get("via") }, 200));
}
