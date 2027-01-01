import { describe, expect, it } from "vitest";

import { makeHarness } from "../support/harness";

const anyString: unknown = expect.any(String);

it("health is public", async () => {
  const harness = makeHarness();
  const response = await harness.get("/api/health");
  expect(response.status).toBe(200);
  expect(response.data).toEqual({
    status: "ok",
    database: true,
    version: anyString,
    apiVersion: "1.0.0",
  });
});

it("every other /api path needs a user (unknown paths answer 404 instead)", async () => {
  const harness = makeHarness();
  expect((await harness.get("/api/nope")).status).toBe(404);
  for (const path of ["/api/me", "/api/api-keys", "/api/sites"]) {
    const response = await harness.get(path);
    expect(response.status, path).toBe(401);
    expect(response.field("error").code).toBe("unauthorized");
  }
});

it("an API key works as Bearer and as x-api-key; a wrong or revoked key is refused", async () => {
  const harness = makeHarness();
  const { key, user } = await harness.user();
  expect((await harness.get("/api/me", { key })).field("user").email).toBe(user.email);
  expect((await harness.get("/api/me", { headers: { "x-api-key": key } })).status).toBe(200);
  expect((await harness.get("/api/me", { key: "ap_wrong" })).status).toBe(401);
});

it("cookie auth is refused when it did not come from the console", async () => {
  const harness = makeHarness();
  await harness.user();
  const response = await harness.post("/api/api-keys", {
    json: { name: "x" },
    headers: { cookie: "__Host-ap_session=abc", origin: "https://evil.example" },
  });
  expect(response.status).toBe(401);
});

it("errors have the standard shape", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const response = await harness.post("/api/api-keys", { key, json: { name: "" } });
  expect(response.status).toBe(400);
  expect(response.data).toEqual({
    error: {
      code: "invalid_request",
      message: anyString,
      details: [{ path: "name", message: anyString }],
      requestId: response.headers.get("x-request-id"),
    },
  });
});
describe("api keys", () => {
  it("creates many keys, lists them, revokes one without touching the rest", async () => {
    const harness = makeHarness();
    const { key } = await harness.user();
    const first = await harness.post("/api/api-keys", { key, json: { name: "laptop" } });
    const second = await harness.post("/api/api-keys", { key, json: { name: "ci" } });
    expect(first.status).toBe(201);
    expect(first.field("apiKey")).toMatch(/^ap_/);
    expect((await harness.get("/api/api-keys", { key })).field("keys")).toHaveLength(3);
    expect((await harness.delete(`/api/api-keys/${first.field("key").id}`, { key })).status).toBe(
      200,
    );
    expect((await harness.get("/api/me", { key: first.field("apiKey") })).status).toBe(401);
    expect((await harness.get("/api/me", { key: second.field("apiKey") })).status).toBe(200);
    expect((await harness.get("/api/me", { key })).status).toBe(200);
  });

  it("can't revoke someone else's key", async () => {
    const harness = makeHarness();
    const one = await harness.user();
    const two = await harness.user();
    const made = await harness.post("/api/api-keys", { key: one.key, json: { name: "mine" } });
    expect(
      (await harness.delete(`/api/api-keys/${made.field("key").id}`, { key: two.key })).status,
    ).toBe(404);
  });
});

describe("admin", () => {
  it("users and apps endpoints are for admins only", async () => {
    const harness = makeHarness();
    const person = await harness.user();
    for (const [method, requestPath] of [
      ["GET", "/api/users"],
      ["GET", "/api/apps"],
    ] as const) {
      expect(
        (await harness.call(method, requestPath, { key: person.key })).status,
        requestPath,
      ).toBe(403);
    }
    const admin = await harness.user("admin@example.com");
    expect((await harness.get("/api/users", { key: admin.key })).field("users")).toHaveLength(2);
    const made = await harness.patch(`/api/users/${person.user.id}/admin`, {
      key: admin.key,
      json: { isAdmin: true },
    });
    expect(made.field("user").isAdmin).toBe(true);
    expect((await harness.get("/api/apps", { key: person.key })).status).toBe(200);
    expect(
      (
        await harness.patch(`/api/users/${admin.user.id}/admin`, {
          key: admin.key,
          json: { isAdmin: false },
        })
      ).field("error").code,
    ).toBe("cannot_demote_self");
  });
});
