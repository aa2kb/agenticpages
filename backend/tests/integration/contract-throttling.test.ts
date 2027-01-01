import { eq } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";

import { apiKeys, rateLimits } from "../../db/schema";
import { GLOBAL_LIMIT_PER_MINUTE } from "../../lib/helpers/ratelimit";
import { expectError } from "../support/contract-helpers";
import { makeHarness } from "../support/harness";
import { required } from "../support/required";

afterEach(() => vi.restoreAllMocks());
it("puts X-RateLimit headers on keyed requests and answers 429 with Retry-After past the global limit", async () => {
  const harness = makeHarness();
  const { key, user } = await harness.user();
  const ok = await harness.get("/api/me", { key });
  expect(ok.headers.get("x-ratelimit-limit")).toBe(String(GLOBAL_LIMIT_PER_MINUTE));
  expect(Number(ok.headers.get("x-ratelimit-remaining"))).toBe(GLOBAL_LIMIT_PER_MINUTE - 1);
  expect(Number(ok.headers.get("x-ratelimit-reset"))).toBeGreaterThan(Date.now() / 1000);
  const [row] = await harness.db.select().from(apiKeys).where(eq(apiKeys.userId, user.id));
  await harness.db
    .update(rateLimits)
    .set({ count: GLOBAL_LIMIT_PER_MINUTE })
    .where(eq(rateLimits.key, `api:k:${required(row).id}`));
  const limited = await harness.get("/api/me", { key });
  expectError(limited, 429, "rate_limited");
  expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(limited.headers.get("x-ratelimit-remaining")).toBe("0");
  // Another key of someone else is not affected.
  expect((await harness.get("/api/me", { key: (await harness.user()).key })).status).toBe(200);
});

it("limits connect exchange per IP, device lookup per user and device poll per code", async () => {
  const harness = makeHarness();
  const ip = { "cf-connecting-ip": "203.0.113.9" };
  for (let i = 0; i < 30; i++) {
    await harness.post("/api/connect/exchange", {
      json: { appId: "app_x", appSecret: "s", code: "c" },
      headers: ip,
    });
  }
  const blocked = await harness.post("/api/connect/exchange", {
    json: { appId: "app_y", appSecret: "s", code: "c" },
    headers: ip,
  });
  expectError(blocked, 429, "rate_limited");
  expect(blocked.headers.get("retry-after")).toMatch(/\S/);
  expect(
    (
      await harness.post("/api/connect/exchange", {
        json: { appId: "app_y", appSecret: "s", code: "c" },
        headers: { "cf-connecting-ip": "203.0.113.10" },
      })
    ).status,
  ).toBe(401);

  const start = (await harness.post("/api/connect/device", { json: { clientName: "Tool" } })).body(
    "device",
  );
  const poll = await harness.post("/api/connect/device/poll", {
    json: { deviceCode: start.deviceCode },
  });
  expect(poll.headers.get("x-ratelimit-limit")).toBe("120");

  const { key } = await harness.user();
  const look = await harness.get(`/api/connect/device/lookup?userCode=${start.userCode}`, {
    key,
  });
  expect(look.status).toBe(200);
  expect(look.headers.get("x-ratelimit-limit")).toBe("60");
});
