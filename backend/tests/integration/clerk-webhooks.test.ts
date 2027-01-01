import { eq } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";

import { users, apiKeys } from "../../db/schema";
import { createClerkSyncFixture, path, profile } from "../support/clerk-fixture";
import { sortedCopy } from "../support/sorted-copy";

const anyDate: unknown = expect.any(Date);

const session = vi.hoisted(() => vi.fn());
vi.mock("@clerk/backend", () => ({ verifyToken: session }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it("rejects unsigned, altered, expired, oversized and wrong-instance deliveries and fails closed without a secret", async () => {
  const harness = createClerkSyncFixture();
  const data = profile("unknown");
  const lookup = vi.fn();
  vi.stubGlobal("fetch", lookup);
  expect((await harness.post(path, { json: {} })).status).toBe(400);
  for (const options of [{ changed: true }, { stale: true }, { instance: "ins_other" }]) {
    expect(await harness.send("user.updated", data, options)).toBe(400);
  }
  expect(await harness.send("user.created", { ...data, payload: "a".repeat(262_144) })).toBe(413);
  delete harness.env.CLERK_WEBHOOK_SIGNING_SECRET;
  expect(await harness.send("user.created", data)).toBe(503);
  expect(lookup).not.toHaveBeenCalled();
  expect(await harness.read()).toEqual([]);
});

it("ignores unrelated cookies and keys before signature verification", async () => {
  const harness = createClerkSyncFixture();
  const { key } = await harness.user();
  const lookup = vi.fn();
  vi.stubGlobal("fetch", lookup);
  const response = await harness.post(path, {
    key,
    json: {},
    headers: { "idempotency-key": "delivery" },
  });
  expect(response.status).toBe(400);
  expect(lookup).not.toHaveBeenCalled();
  expect(await harness.db.select().from(apiKeys)).toMatchObject([{ lastUsedAt: null }]);
  const wrongHost = await harness.post(path, { host: "agenticpages.test", json: {} });
  expect(wrongHost.field("error").code).toBe("invalid_destination");
});

it("refuses redirects without sending the provider key to another destination", async () => {
  const harness = createClerkSyncFixture();
  const lookup = vi.fn().mockResolvedValue(Response.redirect("https://example.test/other", 307));
  vi.stubGlobal("fetch", lookup);
  expect(await harness.send("user.created", { id: "absent" })).toBe(503);
  expect(lookup).toHaveBeenCalledExactlyOnceWith(
    "https://api.clerk.com/v1/users/absent",
    expect.objectContaining({ redirect: "manual" }),
  );
  expect(await harness.read()).toEqual([]);
});

it("returns 5xx for an unavailable provider or failed write, without acknowledging partial state", async () => {
  const harness = createClerkSyncFixture();
  vi.stubGlobal("fetch", async () => new Response(null, { status: 429 }));
  expect(await harness.send("user.created", { id: "unknown" })).toBe(503);
  const first = await harness.user();
  const second = await harness.user();
  expect(await harness.send("user.updated", profile(second.user.clerkId))).toBe(503);
  expect(sortedCopy((await harness.read()).map((u) => u.email))).toEqual([
    first.user.email,
    second.user.email,
  ]);
});

it("does not clear a deletion recorded by the old Worker", async () => {
  const harness = createClerkSyncFixture();
  const { user } = await harness.user();
  await harness.db.update(users).set({ legacyDeleted: true }).where(eq(users.id, user.id));
  await harness.db
    .update(users)
    .set({ legacyDeleted: false, deletedAt: null })
    .where(eq(users.id, user.id));
  expect(await harness.read()).toMatchObject([{ deletedAt: anyDate, legacyDeleted: true }]);
});
