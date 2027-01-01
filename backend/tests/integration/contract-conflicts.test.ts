import { afterEach, expect, it, vi } from "vitest";

import { idempotencyKeys } from "../../db/schema";
import { sha256Hex } from "../../lib/helpers/hash";
import { expectError } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";

afterEach(() => vi.restoreAllMocks());
it("returns 409 idempotency_in_progress while the first request with that body runs", async () => {
  const harness = makeHarness();
  const { key, user } = await harness.user();
  const body = JSON.stringify({ name: "Slow" });
  await harness.db.insert(idempotencyKeys).values({
    userId: user.id,
    key: "slow",
    method: "POST",
    path: "/api/sites",
    requestHash: await sha256Hex(`POST\n/api/sites\n${body}`),
  });
  const response = await harness.post("/api/sites", {
    key,
    body,
    headers: { "content-type": "application/json", "idempotency-key": "slow" },
  });
  expectError(response, 409, "idempotency_in_progress");
  expect(response.headers.get("retry-after")).toBe("1");
});

it("refuses a malformed key", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  expectError(
    await harness.post("/api/sites", {
      key,
      json: {},
      headers: { "idempotency-key": "x".repeat(256) },
    }),
    400,
    "invalid_idempotency_key",
  );
  expect((await harness.get("/api/sites", { key })).field("sites")).toEqual([]);
});
