import { describe, expect, it } from "vitest";

import { makeHarness } from "./support/helpers";
import { required } from "./support/required";

const anyString: unknown = expect.any(String);

describe("auth", () => {
  it("health is public", async () => {
    const h = makeHarness();
    const r = await h.get("/api/health");
    expect(r.status).toBe(200);
    expect(r.data).toEqual({
      status: "ok",
      database: true,
      version: anyString,
      apiVersion: "1.0.0",
    });
  });

  it("every other /api path needs a user (unknown paths answer 404 instead)", async () => {
    const h = makeHarness();
    expect((await h.get("/api/nope")).status).toBe(404);
    for (const path of ["/api/me", "/api/api-keys", "/api/sites"]) {
      const r = await h.get(path);
      expect(r.status, path).toBe(401);
      expect(r.field("error").code).toBe("unauthorized");
    }
  });

  it("an API key works as Bearer and as x-api-key; a wrong or revoked key is refused", async () => {
    const h = makeHarness();
    const { key, user } = await h.user();
    expect((await h.get("/api/me", { key })).field("user").email).toBe(user.email);
    expect((await h.get("/api/me", { headers: { "x-api-key": key } })).status).toBe(200);
    expect((await h.get("/api/me", { key: "ap_wrong" })).status).toBe(401);
  });

  it("cookie auth is refused when it did not come from the console", async () => {
    const h = makeHarness();
    await h.user();
    const r = await h.post("/api/api-keys", {
      json: { name: "x" },
      headers: { cookie: "__Host-ap_session=abc", origin: "https://evil.example" },
    });
    expect(r.status).toBe(401);
  });

  it("errors have the standard shape", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const r = await h.post("/api/api-keys", { key, json: { name: "" } });
    expect(r.status).toBe(400);
    expect(r.data).toEqual({
      error: {
        code: "invalid_request",
        message: anyString,
        details: [{ path: "name", message: anyString }],
        requestId: r.headers.get("x-request-id"),
      },
    });
  });
});

describe("api keys", () => {
  it("creates many keys, lists them, revokes one without touching the rest", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const a = await h.post("/api/api-keys", { key, json: { name: "laptop" } });
    const b = await h.post("/api/api-keys", { key, json: { name: "ci" } });
    expect(a.status).toBe(201);
    expect(a.field("apiKey")).toMatch(/^ap_/);
    expect((await h.get("/api/api-keys", { key })).field("keys")).toHaveLength(3);
    expect((await h.delete(`/api/api-keys/${a.field("key").id}`, { key })).status).toBe(200);
    expect((await h.get("/api/me", { key: a.field("apiKey") })).status).toBe(401);
    expect((await h.get("/api/me", { key: b.field("apiKey") })).status).toBe(200);
    expect((await h.get("/api/me", { key })).status).toBe(200);
  });

  it("can't revoke someone else's key", async () => {
    const h = makeHarness();
    const one = await h.user();
    const two = await h.user();
    const made = await h.post("/api/api-keys", { key: one.key, json: { name: "mine" } });
    expect((await h.delete(`/api/api-keys/${made.field("key").id}`, { key: two.key })).status).toBe(
      404,
    );
  });
});

describe("admin", () => {
  it("users and apps endpoints are for admins only", async () => {
    const h = makeHarness();
    const person = await h.user();
    for (const [m, p] of [
      ["GET", "/api/users"],
      ["GET", "/api/apps"],
    ] as const) {
      expect((await h.call(m, p, { key: person.key })).status, p).toBe(403);
    }
    const admin = await h.user("admin@example.com");
    expect((await h.get("/api/users", { key: admin.key })).field("users")).toHaveLength(2);
    const made = await h.patch(`/api/users/${person.user.id}/admin`, {
      key: admin.key,
      json: { isAdmin: true },
    });
    expect(made.field("user").isAdmin).toBe(true);
    expect((await h.get("/api/apps", { key: person.key })).status).toBe(200);
    expect(
      (
        await h.patch(`/api/users/${admin.user.id}/admin`, {
          key: admin.key,
          json: { isAdmin: false },
        })
      ).field("error").code,
    ).toBe("cannot_demote_self");
  });
});

describe("connect flows", () => {
  async function setup() {
    const h = makeHarness();
    const admin = await h.user("admin@example.com");
    const made = await h.post("/api/apps", {
      key: admin.key,
      json: { name: "Tool", callbackUrl: "https://tool.example/cb" },
    });
    return { h, admin, app: made.field("app"), secret: made.field("appSecret") };
  }

  it("registered app: authorize, then exchange once, and the user's other keys stay valid", async () => {
    const { h, app, secret } = await setup();
    const person = await h.user();
    const info = await h.get(`/api/connect/app-info?app_id=${app.appId}`);
    expect(info.field("name")).toBe("Tool");
    const json = { appId: app.appId };
    const auth = await h.post("/api/connect/authorize", { key: person.key, json });
    expect(auth.status).toBe(200);
    const ex = await h.post("/api/connect/exchange", {
      json: { appId: app.appId, appSecret: secret, code: auth.field("code") },
    });
    expect(ex.status).toBe(200);
    const apiKey = ex.field("apiKey");
    expect(apiKey).toMatch(/^ap_/);
    expect((await h.get("/api/me", { key: apiKey })).field("user").email).toBe(person.user.email);
    expect((await h.get("/api/me", { key: person.key })).status).toBe(200);
    const again = await h.post("/api/connect/exchange", {
      json: { appId: app.appId, appSecret: secret, code: auth.field("code") },
    });
    expect(again.status).toBe(400);
    const wrong = await h.post("/api/connect/exchange", {
      json: { appId: app.appId, appSecret: "nope", code: "x" },
    });
    expect(wrong.status).toBe(401);
    const conns = await h.get("/api/connect/connections", { key: person.key });
    expect(conns.field("connections")).toHaveLength(1);
    await h.delete(`/api/connect/connections/${required(conns.field("connections")[0]).id}`, {
      key: person.key,
    });
    expect((await h.get("/api/me", { key: apiKey })).status).toBe(401);
  });

  it("device flow: start, approve in the console, the tool gets the key once", async () => {
    const { h } = await setup();
    const person = await h.user();
    const start = await h.post("/api/connect/device", {
      json: { clientName: "Claude Code" },
    });
    expect(start.field("userCode")).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const poll = () =>
      h.post("/api/connect/device/poll", {
        json: { deviceCode: start.field("deviceCode") },
      });
    expect((await poll()).field("status")).toBe("pending");
    const look = await h.get(`/api/connect/device/lookup?userCode=${start.field("userCode")}`, {
      key: person.key,
    });
    expect(look.field("clientName")).toBe("Claude Code");
    expect(
      (
        await h.post("/api/connect/device/approve", {
          key: person.key,
          json: { userCode: start.field("userCode").toLowerCase() },
        })
      ).status,
    ).toBe(200);
    const got = await poll();
    expect(got.field("status")).toBe("approved");
    expect((await h.get("/api/me", { key: got.field("apiKey") })).field("user").email).toBe(
      person.user.email,
    );
    expect((await poll()).field("status")).toBe("expired");
  });

  it("device flow: denied", async () => {
    const { h } = await setup();
    const person = await h.user();
    const start = await h.post("/api/connect/device", { json: { clientName: "x" } });
    await h.post("/api/connect/device/approve", {
      key: person.key,
      json: { userCode: start.field("userCode"), approve: false },
    });
    expect(
      (
        await h.post("/api/connect/device/poll", {
          json: { deviceCode: start.field("deviceCode") },
        })
      ).field("status"),
    ).toBe("denied");
  });
});
