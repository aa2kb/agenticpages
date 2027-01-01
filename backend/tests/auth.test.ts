import { describe, expect, it } from "vitest";

import { makeHarness } from "./support/helpers";

describe("auth", () => {
  it("health is public", async () => {
    const h = makeHarness();
    const r = await h.call("GET", "/api/health");
    expect(r.status).toBe(200);
    expect(r.data).toEqual({
      status: "ok",
      database: true,
      version: expect.any(String),
      apiVersion: "1.0.0",
    });
  });

  it("every other /api path needs a user (unknown paths answer 404 instead)", async () => {
    const h = makeHarness();
    expect((await h.call("GET", "/api/nope")).status).toBe(404);
    for (const path of ["/api/me", "/api/api-keys", "/api/sites"]) {
      const r = await h.call("GET", path);
      expect(r.status, path).toBe(401);
      expect(r.data.error.code).toBe("unauthorized");
    }
  });

  it("an API key works as Bearer and as x-api-key; a wrong or revoked key is refused", async () => {
    const h = makeHarness();
    const { key, user } = await h.user();
    expect((await h.call("GET", "/api/me", { key })).data.user.email).toBe(user.email);
    expect((await h.call("GET", "/api/me", { headers: { "x-api-key": key } })).status).toBe(200);
    expect((await h.call("GET", "/api/me", { key: "ap_wrong" })).status).toBe(401);
  });

  it("cookie auth is refused when it did not come from the console", async () => {
    const h = makeHarness();
    await h.user();
    const r = await h.call("POST", "/api/api-keys", {
      json: { name: "x" },
      headers: { cookie: "__Host-ap_session=abc", origin: "https://evil.example" },
    });
    expect(r.status).toBe(401);
  });

  it("errors have the standard shape", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const r = await h.call("POST", "/api/api-keys", { key, json: { name: "" } });
    expect(r.status).toBe(400);
    expect(r.data).toEqual({
      error: {
        code: "invalid_request",
        message: expect.any(String),
        details: [{ path: "name", message: expect.any(String) }],
        requestId: r.headers.get("x-request-id"),
      },
    });
  });
});

describe("api keys", () => {
  it("creates many keys, lists them, revokes one without touching the rest", async () => {
    const h = makeHarness();
    const { key } = await h.user();
    const a = await h.call("POST", "/api/api-keys", { key, json: { name: "laptop" } });
    const b = await h.call("POST", "/api/api-keys", { key, json: { name: "ci" } });
    expect(a.status).toBe(201);
    expect(a.data.apiKey).toMatch(/^ap_/);
    expect((await h.call("GET", "/api/api-keys", { key })).data.keys).toHaveLength(3);
    expect((await h.call("DELETE", `/api/api-keys/${a.data.key.id}`, { key })).status).toBe(200);
    expect((await h.call("GET", "/api/me", { key: a.data.apiKey })).status).toBe(401);
    expect((await h.call("GET", "/api/me", { key: b.data.apiKey })).status).toBe(200);
    expect((await h.call("GET", "/api/me", { key })).status).toBe(200);
  });

  it("can't revoke someone else's key", async () => {
    const h = makeHarness();
    const one = await h.user();
    const two = await h.user();
    const made = await h.call("POST", "/api/api-keys", { key: one.key, json: { name: "mine" } });
    expect(
      (await h.call("DELETE", `/api/api-keys/${made.data.key.id}`, { key: two.key })).status,
    ).toBe(404);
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
    expect((await h.call("GET", "/api/users", { key: admin.key })).data.users).toHaveLength(2);
    const made = await h.call("PATCH", `/api/users/${person.user.id}/admin`, {
      key: admin.key,
      json: { isAdmin: true },
    });
    expect(made.data.user.isAdmin).toBe(true);
    expect((await h.call("GET", "/api/apps", { key: person.key })).status).toBe(200);
    expect(
      (
        await h.call("PATCH", `/api/users/${admin.user.id}/admin`, {
          key: admin.key,
          json: { isAdmin: false },
        })
      ).data.error.code,
    ).toBe("cannot_demote_self");
  });
});

describe("connect flows", () => {
  async function setup() {
    const h = makeHarness();
    const admin = await h.user("admin@example.com");
    const made = await h.call("POST", "/api/apps", {
      key: admin.key,
      json: { name: "Tool", callbackUrl: "https://tool.example/cb" },
    });
    return { h, admin, app: made.data.app, secret: made.data.appSecret as string };
  }

  it("registered app: authorize, then exchange once, and the user's other keys stay valid", async () => {
    const { h, app, secret } = await setup();
    const person = await h.user();
    const info = await h.call("GET", `/api/connect/app-info?app_id=${app.appId}`);
    expect(info.data.name).toBe("Tool");
    const auth = await h.call("POST", "/api/connect/authorize", {
      key: person.key,
      json: { appId: app.appId },
    });
    expect(auth.status).toBe(200);
    const ex = await h.call("POST", "/api/connect/exchange", {
      json: { appId: app.appId, appSecret: secret, code: auth.data.code },
    });
    expect(ex.status).toBe(200);
    expect(ex.data.apiKey).toMatch(/^ap_/);
    expect((await h.call("GET", "/api/me", { key: ex.data.apiKey })).data.user.email).toBe(
      person.user.email,
    );
    expect((await h.call("GET", "/api/me", { key: person.key })).status).toBe(200);
    const again = await h.call("POST", "/api/connect/exchange", {
      json: { appId: app.appId, appSecret: secret, code: auth.data.code },
    });
    expect(again.status).toBe(400);
    const wrong = await h.call("POST", "/api/connect/exchange", {
      json: { appId: app.appId, appSecret: "nope", code: "x" },
    });
    expect(wrong.status).toBe(401);
    const conns = await h.call("GET", "/api/connect/connections", { key: person.key });
    expect(conns.data.connections).toHaveLength(1);
    await h.call("DELETE", `/api/connect/connections/${conns.data.connections[0].id}`, {
      key: person.key,
    });
    expect((await h.call("GET", "/api/me", { key: ex.data.apiKey })).status).toBe(401);
  });

  it("device flow: start, approve in the console, the tool gets the key once", async () => {
    const { h } = await setup();
    const person = await h.user();
    const start = await h.call("POST", "/api/connect/device", {
      json: { clientName: "Claude Code" },
    });
    expect(start.data.userCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const poll = () =>
      h.call("POST", "/api/connect/device/poll", { json: { deviceCode: start.data.deviceCode } });
    expect((await poll()).data.status).toBe("pending");
    const look = await h.call("GET", `/api/connect/device/lookup?userCode=${start.data.userCode}`, {
      key: person.key,
    });
    expect(look.data.clientName).toBe("Claude Code");
    expect(
      (
        await h.call("POST", "/api/connect/device/approve", {
          key: person.key,
          json: { userCode: start.data.userCode.toLowerCase() },
        })
      ).status,
    ).toBe(200);
    const got = await poll();
    expect(got.data.status).toBe("approved");
    expect((await h.call("GET", "/api/me", { key: got.data.apiKey })).data.user.email).toBe(
      person.user.email,
    );
    expect((await poll()).data.status).toBe("expired");
  });

  it("device flow: denied", async () => {
    const { h } = await setup();
    const person = await h.user();
    const start = await h.call("POST", "/api/connect/device", { json: { clientName: "x" } });
    await h.call("POST", "/api/connect/device/approve", {
      key: person.key,
      json: { userCode: start.data.userCode, approve: false },
    });
    expect(
      (
        await h.call("POST", "/api/connect/device/poll", {
          json: { deviceCode: start.data.deviceCode },
        })
      ).data.status,
    ).toBe("denied");
  });
});
