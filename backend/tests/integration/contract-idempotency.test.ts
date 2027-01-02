import { and, eq } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";

import { apiKeys, idempotencyKeys, sites } from "../../db/schema";
import { sha256Hex } from "../../lib/helpers/hash";
import { IDEMPOTENT_OPERATIONS } from "../../lib/middleware/idempotency";
import { OPERATIONS, expectError, fill } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";
import { required } from "../support/required";
import { sortedCopy } from "../support/sorted-copy";

afterEach(() => vi.restoreAllMocks());
it("covers the five creates", () => {
  expect(sortedCopy(IDEMPOTENT_OPERATIONS.map((o) => o.operationId))).toEqual([
    "addSiteDomain",
    "createApiKey",
    "createApp",
    "createSite",
    "createVersion",
  ]);
  for (const operation of IDEMPOTENT_OPERATIONS) {
    const op = required(OPERATIONS.find((x) => x.operationId === operation.operationId));
    expect(operation.method).toBe(op.method.toUpperCase());
    expect(operation.pattern.test(fill(op.path))).toBe(true);
  }
});

it("replays the first response for the same key and body, and creates once", async () => {
  const harness = makeHarness();
  const { key, user } = await harness.user();
  const headers = { "idempotency-key": "create-site-1" };
  const first = await harness.post("/api/sites", { key, json: { name: "Once" }, headers });
  expect(first.status).toBe(201);
  expect(first.headers.get("idempotent-replayed")).toBeNull();
  const second = await harness.post("/api/sites", { key, json: { name: "Once" }, headers });
  expect(second.status).toBe(201);
  expect(second.headers.get("idempotent-replayed")).toBe("true");
  expect(second.data).toEqual(first.data);
  expect(await harness.db.select().from(sites).where(eq(sites.ownerId, user.id))).toHaveLength(1);
  // A different body with the same key is refused.
  expectError(
    await harness.post("/api/sites", { key, json: { name: "Twice" }, headers }),
    422,
    "idempotency_key_reused",
  );
  // Keys are per user.
  const other = await harness.user();
  expect(
    (
      await harness.post("/api/sites", { key: other.key, json: { name: "Once" }, headers })
    ).headers.get("idempotent-replayed"),
  ).toBeNull();
});

it("treats another query string as a different request", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const site = (await harness.post("/api/sites", { key, json: { name: "Query" } })).field("site");
  const versions = `/api/sites/${site.id}/versions`;
  const headers = { "idempotency-key": "new-version-1" };
  const first = await harness.post(`${versions}?empty=true`, { key, headers });
  expect(first.status).toBe(201);
  for (const query of ["?baseVersion=1", ""]) {
    expectError(
      await harness.post(`${versions}${query}`, { key, headers }),
      422,
      "idempotency_key_reused",
    );
  }
  const again = await harness.post(`${versions}?empty=true`, { key, headers });
  expect(again.status).toBe(201);
  expect(again.headers.get("idempotent-replayed")).toBe("true");
  expect(again.data).toEqual(first.data);
});

it("keeps the fingerprint of a request without a query, so stored keys still replay", async () => {
  const harness = makeHarness();
  const { key } = await harness.user();
  const headers = { "idempotency-key": "no-query-1" };
  await harness.post("/api/sites", { key, json: { name: "Same" }, headers });
  const [stored] = await harness.db
    .select()
    .from(idempotencyKeys)
    .where(eq(idempotencyKeys.key, "no-query-1"));
  expect(required(stored).requestHash).toBe(await sha256Hex('POST\n/api/sites\n{"name":"Same"}'));
});

it("replays a new API key's secret but stores it encrypted", async () => {
  const harness = makeHarness();
  const { key, user } = await harness.user();
  const headers = { "idempotency-key": "new-key-1" };
  const first = await harness.post("/api/api-keys", { key, json: { name: "ci" }, headers });
  const again = await harness.post("/api/api-keys", { key, json: { name: "ci" }, headers });
  expect(again.field("apiKey")).toBe(first.field("apiKey"));
  expect(
    (await harness.db.select().from(apiKeys).where(eq(apiKeys.userId, user.id))).filter(
      (k) => k.name === "ci",
    ),
  ).toHaveLength(1);
  const [stored] = await harness.db
    .select()
    .from(idempotencyKeys)
    .where(eq(idempotencyKeys.key, "new-key-1"));
  expect(required(stored).responseCipher).not.toContain(first.field("apiKey"));
});

it("forgets failed requests, refuses a running one, and expires after 24 hours", async () => {
  const harness = makeHarness();
  const { key, user } = await harness.user();
  const headers = { "idempotency-key": "retry-me" };
  expect(
    (await harness.post("/api/sites", { key, json: { subdomain: "admin" }, headers })).status,
  ).toBe(400);
  expect(
    await harness.db.select().from(idempotencyKeys).where(eq(idempotencyKeys.userId, user.id)),
  ).toHaveLength(0);

  await harness.db.insert(idempotencyKeys).values({
    userId: user.id,
    key: "running",
    method: "POST",
    path: "/api/sites",
    requestHash: "x",
  });
  const busy = await harness.post("/api/sites", {
    key,
    json: {},
    headers: { "idempotency-key": "running" },
  });
  expect([409, 422]).toContain(busy.status);

  const first = await harness.post("/api/sites", {
    key,
    json: {},
    headers: { "idempotency-key": "old" },
  });
  await harness.db
    .update(idempotencyKeys)
    .set({ createdAt: new Date(Date.now() - 25 * 3_600_000) })
    .where(and(eq(idempotencyKeys.userId, user.id), eq(idempotencyKeys.key, "old")));
  const fresh = await harness.post("/api/sites", {
    key,
    json: {},
    headers: { "idempotency-key": "old" },
  });
  expect(fresh.status).toBe(201);
  expect(fresh.headers.get("idempotent-replayed")).toBeNull();
  expect(fresh.field("site").id).not.toBe(first.field("site").id);
});
