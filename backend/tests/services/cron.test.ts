import { describe, expect, it, vi } from "vitest";

import { domains } from "../../db/schema";
import { processPendingCerts } from "../../lib/services/domains";
import { makeHarness } from "../support/helpers";
import { seedSite } from "../support/test-seed";

const service = { authorization: "Bearer service-token-for-tests" };

describe("cron endpoints", () => {
  it("refuse callers without the service token", async () => {
    const h = makeHarness();
    const { key } = await h.user("admin@example.com");
    for (const path of ["/api/cron/sync-analytics", "/api/cron/process-pending-certs"]) {
      expect((await h.call("POST", path)).status, path).toBe(401);
      expect(
        (await h.call("POST", path, { headers: { authorization: "Bearer wrong" } })).status,
        path,
      ).toBe(401);
      // Not even an admin's API key.
      expect((await h.call("POST", path, { key })).status, path).toBe(401);
    }
  });

  it("refuse everything when no service token is configured", async () => {
    const h = makeHarness({ SERVICE_ACCOUNT_API_TOKEN: undefined });
    expect(
      (
        await h.call("POST", "/api/cron/process-pending-certs", {
          headers: { authorization: "Bearer " },
        })
      ).status,
    ).toBe(401);
  });

  it("process-pending-certs moves custom domains forward and reports counts", async () => {
    const h = makeHarness();
    const admin = await h.user("admin@example.com");
    const site = await seedSite(h, admin.user.id);
    await h.call("POST", `/api/sites/${site.id}/domains`, {
      key: admin.key,
      json: { fqdn: "one.example.com" },
    });
    const second = await seedSite(h, admin.user.id);
    await h.call("POST", `/api/sites/${second.id}/domains`, {
      key: admin.key,
      json: { fqdn: "two.example.com" },
    });
    await h.call("POST", `/api/sites/${site.id}/domains`, {
      key: admin.key,
      json: { name: "plain" },
    });

    const results = [];
    for (let i = 0; i < 4; i++) {
      results.push(
        (await h.call("POST", "/api/cron/process-pending-certs", { headers: service })).data,
      );
    }
    expect(results[0]).toEqual({ processed: 2, activated: 0, failed: 0, errors: [] });
    expect(results[2]).toEqual({ processed: 2, activated: 2, failed: 0, errors: [] });
    expect(results[3]).toEqual({ processed: 0, activated: 0, failed: 0, errors: [] });
    expect(
      (await h.db.select().from(domains)).filter((d) => d.dnsStatus === "active"),
    ).toHaveLength(3);
  });

  it("checks every pending certificate and reports per-domain errors without stopping", async () => {
    const h = makeHarness({ SAAS_MODE: "live", CF_SAAS_TOKEN: "t", CF_ZONE_ID: "z" });
    const admin = await h.user("admin@example.com");
    const site = await seedSite(h, admin.user.id);
    const ok = (id: string) =>
      new Response(
        JSON.stringify({
          success: true,
          result: { id, status: "pending", ssl: { status: "initializing" } },
        }),
      );
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ok(`cf${++n}`)),
    );
    await h.call("POST", `/api/sites/${site.id}/domains`, {
      key: admin.key,
      json: { fqdn: "a.example.com" },
    });
    const second = await seedSite(h, admin.user.id);
    await h.call("POST", `/api/sites/${second.id}/domains`, {
      key: admin.key,
      json: { fqdn: "b.example.com" },
    });
    const owner = await h.user();
    const mine = await seedSite(h, owner.user.id);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ok("never")),
    );
    await h.call("POST", `/api/sites/${mine.id}/domains`, {
      key: owner.key,
      json: { fqdn: "c.example.com" },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        if (String(url).endsWith("/cf1")) return new Response("{}", { status: 500 });
        return new Response(
          JSON.stringify({
            success: true,
            result: { id: "cf2", status: "active", ssl: { status: "active" } },
          }),
        );
      }),
    );
    try {
      const run = await processPendingCerts({ env: h.env, db: h.db });
      expect(run).toMatchObject({ processed: 3, activated: 2, failed: 0 });
      expect(run.errors).toHaveLength(1);
      expect(run.errors[0]).toMatch(/^a\.example\.com: /);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("sync-analytics answers 503 until Cloudflare analytics is set up, and validates weeks", async () => {
    const h = makeHarness();
    const r = await h.call("POST", "/api/cron/sync-analytics", { headers: service });
    expect(r.status).toBe(503);
    expect(r.field("error").code).toBe("not_configured");
    expect(
      (await h.call("POST", "/api/cron/sync-analytics?weeks=13", { headers: service })).status,
    ).toBe(400);
  });

  it("sync-analytics runs with the service token when configured", async () => {
    const h = makeHarness({ CF_ACCOUNT_ID: "a", CF_ANALYTICS_TOKEN: "t" });
    const owner = await h.user();
    const site = await seedSite(h, owner.user.id);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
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
      ),
    );
    try {
      const r = await h.call("POST", "/api/cron/sync-analytics?weeks=3", { headers: service });
      expect(r.status).toBe(200);
      expect(r.data).toEqual({ processed: 1, updated: 1, weeks: 1 });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
