import { afterEach, expect, it, vi } from "vitest";

import { expectError } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";

afterEach(() => vi.restoreAllMocks());
it("gives 413 payload_too_large above the body cap, by header or by stream", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const big = JSON.stringify({ name: "x".repeat(5 * 1024 * 1024) });
  expectError(
    await harness.post("/api/sites", {
      key,
      body: big,
      headers: { "content-type": "application/json", "content-length": String(big.length) },
    }),
    413,
    "payload_too_large",
  );
  const stream = new Blob([big]).stream();
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    body: stream,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    duplex: "half",
  };
  const res = await harness.api.fetch(
    new Request("https://app.agenticpages.test/api/sites", init),
    harness.env,
    { waitUntil() {}, passThroughOnException() {}, props: {} },
  );
  expect(res.status).toBe(413);
  expect(await res.json()).toMatchObject({ error: { code: "payload_too_large" } });
});

it("turns an unexpected failure into 500 internal_error and logs the request id without secrets", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const db = harness.env.DB;
  const originalQuery = db.query.bind(db);
  db.query = new Proxy(originalQuery, {
    apply(target, context, parameters: unknown[]) {
      const [query] = parameters;
      let sql: unknown = query;
      if (query !== null && typeof query === "object" && "text" in query) sql = query.text;
      if (typeof sql === "string" && /^select .* from "sites"/i.test(sql)) {
        throw new Error("database exploded\n    at private@example.test:1:2");
      }
      const result: unknown = Reflect.apply(target, context, parameters);
      return result;
    },
  });
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const response = await harness.get("/api/sites/st_aaaaaaaaaaaaaaaa", {
    key,
    headers: { "x-request-id": "trace-1234567" },
  });
  expectError(response, 500, "internal_error");
  expect(response.field("error").requestId).toBe("trace-1234567");
  expect(response.field("error").message).not.toContain("exploded");
  const event = { code: "Error", level: "error", operation: "api.request" };
  const line = JSON.stringify({ ...event, traceId: "trace-1234567" });
  expect(log.mock.calls).toStrictEqual([[line]]);
});
it("echoes a valid x-request-id, replaces an unsafe one and makes one up otherwise", async () => {
  const harness = makeHarness();
  expect(
    (
      await harness.get("/api/health", { headers: { "x-request-id": "my-trace.id:42" } })
    ).headers.get("x-request-id"),
  ).toBe("my-trace.id:42");
  const bad = (
    await harness.get("/api/health", { headers: { "x-request-id": "bad id\twith spaces" } })
  ).headers.get("x-request-id");
  expect(bad).toMatch(/^req_[a-z0-9]{20}$/);
  const made = (await harness.get("/api/me")).headers.get("x-request-id");
  expect(made).toMatch(/^req_[a-z0-9]{20}$/);
});

it("lets browsers read the request id and limit headers", async () => {
  const harness = makeHarness();
  const response = await harness.get("/api/health", {
    headers: { origin: "https://example.com" },
  });
  const exposed = (response.headers.get("access-control-expose-headers") ?? "").toLowerCase();
  for (const name of [
    "x-request-id",
    "retry-after",
    "x-ratelimit-limit",
    "x-ratelimit-remaining",
    "x-ratelimit-reset",
    "idempotent-replayed",
  ]) {
    expect(exposed).toContain(name);
  }
});
