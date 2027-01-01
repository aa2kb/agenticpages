import { expect, it, vi } from "vitest";

import { domains } from "../../../db/schema";
import { processPendingCerts } from "../../../lib/services/domains";
import type { Harness } from "../../support/harness";
import { makeHarness } from "../../support/harness";
import { seedSite } from "../../support/test-seed";

const service = { authorization: "Bearer service-token-for-tests" };

async function seedPending(harness: Harness): Promise<void> {
  const admin = await harness.user("admin@example.com");
  const site = await seedSite(harness, admin.user.id);
  const ok = (id: string): Response =>
    Response.json({
      success: true,
      result: { id, status: "pending", ssl: { status: "initializing" } },
    });
  let count = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ok(`cf${++count}`)),
  );
  await harness.call("POST", `/api/sites/${site.id}/domains`, {
    key: admin.key,
    json: { fqdn: "a.example.com" },
  });
  const second = await seedSite(harness, admin.user.id);
  await harness.call("POST", `/api/sites/${second.id}/domains`, {
    key: admin.key,
    json: { fqdn: "b.example.com" },
  });
  const owner = await harness.user();
  const mine = await seedSite(harness, owner.user.id);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ok("never")),
  );
  await harness.call("POST", `/api/sites/${mine.id}/domains`, {
    key: owner.key,
    json: { fqdn: "c.example.com" },
  });
}
it("refuse callers without the service token", async () => {
  const harness = makeHarness();
  const { key } = await harness.user("admin@example.com");
  for (const path of ["/api/cron/sync-analytics", "/api/cron/process-pending-certs"]) {
    expect((await harness.call("POST", path)).status, path).toBe(401);
    expect(
      (await harness.call("POST", path, { headers: { authorization: "Bearer wrong" } })).status,
      path,
    ).toBe(401);
    // Not even an admin's API key.
    expect((await harness.call("POST", path, { key })).status, path).toBe(401);
  }
});

it("refuse everything when no service token is configured", async () => {
  const harness = makeHarness({ SERVICE_ACCOUNT_API_TOKEN: undefined });
  expect(
    (
      await harness.call("POST", "/api/cron/process-pending-certs", {
        headers: { authorization: "Bearer " },
      })
    ).status,
  ).toBe(401);
});

it("process-pending-certs moves custom domains forward and reports counts", async () => {
  const harness = makeHarness();
  const admin = await harness.user("admin@example.com");
  const site = await seedSite(harness, admin.user.id);
  await harness.call("POST", `/api/sites/${site.id}/domains`, {
    key: admin.key,
    json: { fqdn: "one.example.com" },
  });
  const second = await seedSite(harness, admin.user.id);
  await harness.call("POST", `/api/sites/${second.id}/domains`, {
    key: admin.key,
    json: { fqdn: "two.example.com" },
  });
  await harness.call("POST", `/api/sites/${site.id}/domains`, {
    key: admin.key,
    json: { name: "plain" },
  });

  const results = [];
  for (let i = 0; i < 4; i++) {
    results.push(
      (await harness.call("POST", "/api/cron/process-pending-certs", { headers: service })).data,
    );
  }
  expect(results[0]).toEqual({ processed: 2, activated: 0, failed: 0, errors: [] });
  expect(results[2]).toEqual({ processed: 2, activated: 2, failed: 0, errors: [] });
  expect(results[3]).toEqual({ processed: 0, activated: 0, failed: 0, errors: [] });
  expect(
    (await harness.db.select().from(domains)).filter((d) => d.dnsStatus === "active"),
  ).toHaveLength(3);
});

it("checks every pending certificate and reports per-domain errors without stopping", async () => {
  const harness = makeHarness({ SAAS_MODE: "live", CF_SAAS_TOKEN: "t", CF_ZONE_ID: "z" });
  await seedPending(harness);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request) => {
      if ((url instanceof Request ? url.url : url.toString()).endsWith("/cf1")) {
        return new Response("{}", { status: 500 });
      }
      return Response.json({
        success: true,
        result: { id: "cf2", status: "active", ssl: { status: "active" } },
      });
    }),
  );
  try {
    const run = await processPendingCerts({ env: harness.env, db: harness.db });
    expect(run).toMatchObject({ processed: 3, activated: 2, failed: 0 });
    expect(run.errors).toHaveLength(1);
    expect(run.errors[0]).toMatch(/^a\.example\.com: /);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("sync-analytics answers 503 until Cloudflare analytics is set up, and validates weeks", async () => {
  const harness = makeHarness();
  const response = await harness.call("POST", "/api/cron/sync-analytics", { headers: service });
  expect(response.status).toBe(503);
  expect(response.field("error").code).toBe("not_configured");
  expect(
    (await harness.call("POST", "/api/cron/sync-analytics?weeks=13", { headers: service })).status,
  ).toBe(400);
});

it("sync-analytics runs with the service token when configured", async () => {
  const harness = makeHarness({ CF_ACCOUNT_ID: "a", CF_ANALYTICS_TOKEN: "t" });
  const owner = await harness.user();
  const site = await seedSite(harness, owner.user.id);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        data: [
          {
            site_id: site.id,
            day: new Date().toISOString().slice(0, 10),
            visitor: "v",
            views: 2,
            seconds: 5,
          },
        ],
      }),
    ),
  );
  try {
    const response = await harness.call("POST", "/api/cron/sync-analytics?weeks=3", {
      headers: service,
    });
    expect(response.status).toBe(200);
    expect(response.data).toEqual({ processed: 1, updated: 1, weeks: 1 });
  } finally {
    vi.unstubAllGlobals();
  }
});
