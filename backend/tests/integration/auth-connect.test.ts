import { expect, it } from "vitest";

import type { TestResponse, TestUser, Harness } from "../support/harness";
import { makeHarness } from "../support/harness";
import type { Fields } from "../support/read-response";
import { required } from "../support/required";

async function createAuthFixture(): Promise<{
  h: Harness;
  admin: TestUser;
  app: Fields["app"];
  secret: string;
}> {
  const harness = makeHarness();
  const admin = await harness.user("admin@example.com");
  const made = await harness.post("/api/apps", {
    key: admin.key,
    json: { name: "Tool", callbackUrl: "https://tool.example/cb" },
  });
  return { h: harness, admin, app: made.field("app"), secret: made.field("appSecret") };
}

it("registered app: authorize, then exchange once, and the user's other keys stay valid", async () => {
  const { h: harness, app, secret } = await createAuthFixture();
  const person = await harness.user();
  const info = await harness.get(`/api/connect/app-info?app_id=${app.appId}`);
  expect(info.field("name")).toBe("Tool");
  const json = { appId: app.appId };
  const auth = await harness.post("/api/connect/authorize", { key: person.key, json });
  expect(auth.status).toBe(200);
  const ex = await harness.post("/api/connect/exchange", {
    json: { appId: app.appId, appSecret: secret, code: auth.field("code") },
  });
  expect(ex.status).toBe(200);
  const apiKey = ex.field("apiKey");
  expect(apiKey).toMatch(/^ap_/);
  expect((await harness.get("/api/me", { key: apiKey })).field("user").email).toBe(
    person.user.email,
  );
  expect((await harness.get("/api/me", { key: person.key })).status).toBe(200);
  const again = await harness.post("/api/connect/exchange", {
    json: { appId: app.appId, appSecret: secret, code: auth.field("code") },
  });
  expect(again.status).toBe(400);
  const wrong = await harness.post("/api/connect/exchange", {
    json: { appId: app.appId, appSecret: "nope", code: "x" },
  });
  expect(wrong.status).toBe(401);
  const conns = await harness.get("/api/connect/connections", { key: person.key });
  expect(conns.field("connections")).toHaveLength(1);
  await harness.delete(`/api/connect/connections/${required(conns.field("connections")[0]).id}`, {
    key: person.key,
  });
  expect((await harness.get("/api/me", { key: apiKey })).status).toBe(401);
});

it("device flow: start, approve in the console, the tool gets the key once", async () => {
  const { h: harness } = await createAuthFixture();
  const person = await harness.user();
  const start = await harness.post("/api/connect/device", {
    json: { clientName: "Claude Code" },
  });
  expect(start.field("userCode")).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  const poll = (): Promise<TestResponse> =>
    harness.post("/api/connect/device/poll", {
      json: { deviceCode: start.field("deviceCode") },
    });
  expect((await poll()).field("status")).toBe("pending");
  const look = await harness.get(`/api/connect/device/lookup?userCode=${start.field("userCode")}`, {
    key: person.key,
  });
  expect(look.field("clientName")).toBe("Claude Code");
  expect(
    (
      await harness.post("/api/connect/device/approve", {
        key: person.key,
        json: { userCode: start.field("userCode").toLowerCase() },
      })
    ).status,
  ).toBe(200);
  const got = await poll();
  expect(got.field("status")).toBe("approved");
  expect((await harness.get("/api/me", { key: got.field("apiKey") })).field("user").email).toBe(
    person.user.email,
  );
  expect((await poll()).field("status")).toBe("expired");
});

it("device flow: denied", async () => {
  const { h: harness } = await createAuthFixture();
  const person = await harness.user();
  const start = await harness.post("/api/connect/device", { json: { clientName: "x" } });
  await harness.post("/api/connect/device/approve", {
    key: person.key,
    json: { userCode: start.field("userCode"), approve: false },
  });
  expect(
    (
      await harness.post("/api/connect/device/poll", {
        json: { deviceCode: start.field("deviceCode") },
      })
    ).field("status"),
  ).toBe("denied");
});
