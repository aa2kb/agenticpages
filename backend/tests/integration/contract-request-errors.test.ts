import { afterEach, expect, it, vi } from "vitest";

import { API_OPS, getDoc, opDoc, expectError, fill } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";
import { sortedCopy } from "../support/sorted-copy";

const anyString: unknown = expect.any(String);
afterEach(() => vi.restoreAllMocks());
it("answers every user and admin operation without a key with 401, and service ones without the token with 401", async () => {
  const harness = makeHarness();
  const protectedOps = API_OPS.filter((o) => o.access !== "public");
  expect(protectedOps.length).toBeGreaterThan(50);
  for (const op of protectedOps) {
    const response = await harness.call(op.method.toUpperCase(), fill(op.path), {
      json: op.method === "get" || op.method === "delete" ? undefined : {},
    });
    expectError(response, 401, "unauthorized");
  }
});

it("answers every admin operation with a user's key with 403", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const adminOps = API_OPS.filter((o) => o.access === "admin");
  expect(adminOps.length).toBeGreaterThan(5);
  for (const op of adminOps) {
    const response = await harness.call(
      op.method.toUpperCase(),
      fill(op.path, { id: "us_aaaaaaaaaaaaaaaa" }),
      { key, json: op.method === "get" || op.method === "delete" ? undefined : {} },
    );
    expect(response.status, op.operationId).toBe(403);
    expectError(response, 403, "forbidden");
  }
});

it("refuses a wrong-shaped JSON body on every operation with field details", async () => {
  const harness = makeHarness();
  const { key } = await harness.user("admin@example.com");
  const doc = await getDoc(harness);
  const withJson = API_OPS.filter(
    (operation) =>
      operation.access !== "service" &&
      opDoc(doc, operation.operationId).requestBody?.content["application/json"] !== undefined,
  );
  expect(withJson.length).toBeGreaterThan(20);
  for (const op of withJson) {
    const response = await harness.call(op.method.toUpperCase(), fill(op.path), {
      key,
      json: [1, 2, 3],
    });
    expect(response.status, op.operationId).toBe(400);
    expectError(response, 400, "invalid_request");
    expect(Array.isArray(response.body("validation").error.details), op.operationId).toBe(true);
    expect(response.body("validation").error.details[0]).toEqual({
      path: anyString,
      message: anyString,
    });
  }
});

it("lists every field problem in details", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const response = await harness.post("/api/sites", {
    key,
    json: { name: "", subdomain: "x".repeat(64), description: 5 },
  });
  expectError(response, 400, "invalid_request");
  expect(sortedCopy(response.body("validation").error.details.map((d) => d.path))).toEqual([
    "description",
    "name",
    "subdomain",
  ]);
});

it("gives 404 not_found for an unknown endpoint and 405 with Allow for a wrong method", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  expectError(await harness.get("/api/nope", { key }), 404, "not_found");
  const wrong = await harness.put("/api/sites", { key, json: {} });
  expectError(wrong, 405, "method_not_allowed");
  expect(wrong.headers.get("allow")).toBe("POST, GET, HEAD");
  const health = await harness.delete("/api/health", { key });
  expectError(health, 405, "method_not_allowed");
});

it("gives 400 invalid_json for a malformed body", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const response = await harness.post("/api/sites", {
    key,
    body: '{"name": ',
    headers: { "content-type": "application/json" },
  });
  expectError(response, 400, "invalid_json");
  expect((await harness.get("/api/sites", { key })).field("sites")).toEqual([]);
});
