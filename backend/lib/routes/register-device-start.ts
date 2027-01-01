import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";

import { deviceSessions, users } from "../../db/schema";
import { decryptText, sha256Hex } from "../helpers/hash";
import { newId, randomSecret } from "../helpers/ids";
import { defineOp, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { limits, clientIp, limitRequest, rateLimit } from "../helpers/ratelimit";
import { hasAccountAccess } from "../services/account-access";
import type { AppEnv } from "../types";

const MINUTE_MS = 60_000;
const SECONDS_PER_MINUTE = 60;
const deviceUser = z.object({ email: z.string() });
const DEVICE_MINUTES = 10;
const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ23456789";

const userCode = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = Array.from(bytes, (b) => USER_CODE_ALPHABET[b % USER_CODE_ALPHABET.length]).join(
    "",
  );
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
};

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
        user: deviceUser.optional(),
      }),
    ),
  },
});

function deviceClientName(input: { clientName: string } | undefined): string {
  return input?.clientName ?? "agent tool";
}
function registerDevicePoll(api: OpenAPIHono<AppEnv>): void {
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
    return c.json(await claimDevice(db, session, c.env.TOKEN_ENCRYPTION_KEY), 200);
  });
}

/** Register the device login and single-use credential pickup. */
export function registerDeviceStart(api: OpenAPIHono<AppEnv>): void {
  api.openapi(deviceStart, async (c) => {
    const db = c.get("db");
    await limitRequest(c, `device-start:${clientIp(c)}`, limits.start);
    const clientName = deviceClientName(c.req.valid("json"));
    const deviceCode = randomSecret(32);
    const code = userCode();
    await db.insert(deviceSessions).values({
      id: newId("ds"),
      deviceCodeHash: await sha256Hex(deviceCode),
      userCode: code,
      clientName,
      expiresAt: new Date(Date.now() + DEVICE_MINUTES * MINUTE_MS),
    });
    const uri = `${c.env.APP_URL}/connect/device`;
    return c.json(
      {
        deviceCode,
        userCode: code,
        verificationUri: uri,
        verificationUriComplete: `${uri}?code=${code}`,
        expiresIn: DEVICE_MINUTES * SECONDS_PER_MINUTE,
        interval: 3,
      },
      200,
    );
  });

  registerDevicePoll(api);
}
type DeviceResponse =
  | { status: "expired" | "denied" }
  | { status: "approved"; apiKey: string; user: { email: string } };
async function claimDevice(
  db: AppEnv["Variables"]["db"],
  session: typeof deviceSessions.$inferSelect,
  secret: string | undefined,
): Promise<DeviceResponse> {
  // Approved: hand the key over once.
  const [claimed] = await db
    .update(deviceSessions)
    .set({ status: "claimed", keyCipher: null })
    .where(and(eq(deviceSessions.id, session.id), eq(deviceSessions.status, "approved")))
    .returning({ id: deviceSessions.id });
  if (!claimed || !session.keyCipher || !secret) {
    return { status: "expired" };
  }
  const apiKey = await decryptText(secret, session.keyCipher);
  const [user] = session.userId
    ? await db.select().from(users).where(eq(users.id, session.userId)).limit(1)
    : [];
  if (!user || !hasAccountAccess(user)) return { status: "denied" };
  return { status: "approved", apiKey, user: { email: user.email } };
}
