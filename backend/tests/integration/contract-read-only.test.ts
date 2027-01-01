import { afterEach, expect, it, vi } from "vitest";

import { apiKeys, idempotencyKeys, rateLimits } from "../../db/schema";
import { API_OPS, expectError, fill } from "../support/contract-helpers";
import type { TestResponse } from "../support/harness";
import { makeHarness } from "../support/harness";

afterEach(() => vi.restoreAllMocks());
it("refuses every mutation before auth, parsing, idempotency, uploads and webhooks", async () => {
  const harness = makeHarness({ AP_READ_ONLY: "1" });
  for (const op of API_OPS.filter((o) => o.method !== "get")) {
    const res = await harness.call(op.method.toUpperCase(), fill(op.path), {
      headers: { "Idempotency-Key": "pause" },
    });
    expectError(res, 503, "read_only");
    expect(res.headers.get("retry-after")).toBe("60");
    expect(res.field("error").message).toContain("temporarily read-only");
  }
  expect(harness.sent).toHaveLength(0);
  expect(harness.r2.objects.size).toBe(0);
  expect(await harness.db.select().from(idempotencyKeys)).toHaveLength(0);
});

it("retains authenticated reads, blocks mixed MCP batches and resumes without a rebuild", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  expect((await harness.get("/api/health")).headers.get("x-ap-read-only")).toBe("0");
  harness.env.AP_READ_ONLY = "1";
  for (const path of [
    "/api/me",
    "/api/workspaces",
    "/api/workspaces/current/activity",
    "/api/sites",
    "/api/health",
  ]) {
    expect((await harness.get(path, { key })).status, path).toBe(200);
  }
  expect((await harness.get("/api/me")).status).toBe(401);
  const tool = (name: string): Record<string, unknown> => ({
    jsonrpc: "2.0",
    method: "tools/call",
    id: 1,
    params: { name, arguments: {} },
  });
  const rpc = (json: unknown): Promise<TestResponse> => harness.post("/mcp", { key, json });
  expect((await rpc(tool("list_sites"))).body("rpc").result.isError).toBe(false);
  for (const msg of [tool("publish_site"), [tool("list_sites"), tool("create_site")]]) {
    const response = await rpc(msg);
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("60");
  }
  expect((await harness.db.select().from(apiKeys))[0]?.lastUsedAt).toBeNull();
  expect(await harness.db.select().from(rateLimits)).toHaveLength(0);
  harness.env.AP_READ_ONLY = "0";
  expect((await harness.post("/api/api-keys", { key, json: { name: "resumed" } })).status).toBe(
    201,
  );
});
