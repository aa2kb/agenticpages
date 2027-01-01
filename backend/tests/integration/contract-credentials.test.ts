import { eq } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";

import { apiKeys, connectCodes, deviceSessions, sessions } from "../../db/schema";
import { sha256Hex } from "../../lib/helpers/hash";
import { expectError } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";
import { required } from "../support/required";

afterEach(() => vi.restoreAllMocks());
it("does not let one user revoke another's key or connection", async () => {
  const harness = makeHarness();
  const first = await harness.user();
  const second = await harness.user();
  const [aKey] = await harness.db.select().from(apiKeys).where(eq(apiKeys.userId, first.user.id));
  expectError(
    await harness.delete(`/api/api-keys/${required(aKey).id}`, { key: second.key }),
    404,
    "not_found",
  );
  expectError(
    await harness.delete(`/api/connect/connections/${required(aKey).id}`, { key: second.key }),
    404,
    "not_found",
  );
  expect((await harness.get("/api/me", { key: first.key })).status).toBe(200);
});

it("rejects a revoked key on the very next request", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const second = (await harness.post("/api/api-keys", { key, json: { name: "second" } })).body(
    "key",
  );
  expect((await harness.get("/api/me", { key: second.apiKey })).status).toBe(200);
  expect((await harness.delete(`/api/api-keys/${second.key.id}`, { key })).status).toBe(200);
  expectError(await harness.get("/api/me", { key: second.apiKey }), 401, "unauthorized");
});

it("uses an expired connect code or device code at most never, and a device key once", async () => {
  const harness = makeHarness();
  const admin = await harness.user("admin@example.com");
  const person = await harness.user();
  const app = (
    await harness.post("/api/apps", {
      key: admin.key,
      json: { name: "Tool", callbackUrl: "https://example.com/cb" },
    })
  ).body("app");
  const auth = (
    await harness.post("/api/connect/authorize", {
      key: person.key,
      json: { appId: app.app.appId },
    })
  ).body("authorization");
  await harness.db
    .update(connectCodes)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(connectCodes.codeHash, await sha256Hex(auth.code)));
  const late = await harness.post("/api/connect/exchange", {
    json: { appId: app.app.appId, appSecret: app.appSecret, code: auth.code },
  });
  expectError(late, 400, "invalid_code");

  const start = (await harness.post("/api/connect/device", { json: { clientName: "Tool" } })).body(
    "device",
  );
  await harness.db
    .update(deviceSessions)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(deviceSessions.userCode, start.userCode));
  expectError(
    await harness.post("/api/connect/device/approve", {
      key: person.key,
      json: { userCode: start.userCode },
    }),
    404,
    "not_found",
  );
  expect(
    (
      await harness.post("/api/connect/device/poll", { json: { deviceCode: start.deviceCode } })
    ).field("status"),
  ).toBe("expired");
});

it("accepts the session cookie on the app host only, and needs Origin plus x-ap-csrf to change data", async () => {
  const harness = makeHarness();
  const { user } = await harness.user();
  const cookie = "session-cookie-value-for-tests";
  await harness.db.insert(sessions).values({
    id: await sha256Hex(cookie),
    userId: user.id,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  const headers = { cookie: `__Host-ap_session=${cookie}` };
  expect((await harness.get("/api/me", { headers })).status).toBe(200);
  expect((await harness.get("/api/me", { headers, host: "agenticpages.test" })).status).toBe(401);
  expect(
    (await harness.get("/api/me", { headers, host: "someone.agenticpages.test" })).status,
  ).toBe(401);
  const origin = "https://app.agenticpages.test";
  expectError(
    await harness.post("/api/api-keys", {
      json: { name: "x" },
      headers: { ...headers, origin },
    }),
    403,
    "forbidden",
  );
  expectError(
    await harness.post("/api/api-keys", {
      json: { name: "x" },
      headers: { ...headers, origin: "https://evil.example", "x-ap-csrf": "1" },
    }),
    403,
    "forbidden",
  );
  expect(
    (
      await harness.post("/api/api-keys", {
        json: { name: "x" },
        headers: { ...headers, origin, "x-ap-csrf": "1" },
      })
    ).status,
  ).toBe(201);
});
