import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { domains } from "../../db/schema";
import { MAX_DOMAINS_PER_SITE, parseFqdn, resolveRequest } from "../../lib/services/domains";
import { dnsStatusFor } from "../../lib/services/saas";
import { makeHarness } from "../support/helpers";
import { seedSite } from "../support/test-seed";

describe("domain names", () => {
  it("parses custom hosts and refuses bad ones", () => {
    expect(parseFqdn("Docs.Example.com")).toEqual({
      hostname: "docs.example.com",
      subdomain: "docs",
      domain: "example.com",
    });
    expect(parseFqdn("example.com")).toEqual({
      hostname: "example.com",
      subdomain: "@",
      domain: "example.com",
    });
    for (const bad of [
      "docs.example.com.",
      "127.0.0.1",
      "example.com:443",
      "user@host.com",
      "localhost",
      "a_b.example.com",
      "10.0.0.1",
      "-x.example.com",
      "x..com",
      `${"a".repeat(64)}.com`,
    ]) {
      expect(() => parseFqdn(bad), bad).toThrow();
    }
  });

  it("keeps our own domain and the edge target out of custom domains", () => {
    const { env } = makeHarness();
    expect(() => resolveRequest(env, { fqdn: "x.agenticpages.test" })).toThrow(/name/);
    expect(() => resolveRequest(env, { fqdn: "edge.agenticpages.test" })).toThrow();
    expect(() => resolveRequest(env, { name: "app" })).toThrow(/reserved/);
    expect(() => resolveRequest(env, { name: "ab" })).toThrow();
    expect(() => resolveRequest(env, { name: "ok-name", fqdn: "x.example.com" })).toThrow();
    expect(() => resolveRequest(env, {})).toThrow();
    expect(resolveRequest(env, { name: "Handbook" })).toMatchObject({
      type: "organization",
      hostname: "handbook.agenticpages.test",
    });
  });

  it("maps Cloudflare statuses to one", () => {
    expect(dnsStatusFor({ hostnameStatus: "pending", sslStatus: "pending_validation" })).toBe(
      "pending_dns",
    );
    expect(dnsStatusFor({ hostnameStatus: "active", sslStatus: "pending_issuance" })).toBe(
      "pending_cert",
    );
    expect(dnsStatusFor({ hostnameStatus: "active", sslStatus: "active" })).toBe("active");
    expect(dnsStatusFor({ hostnameStatus: "blocked", sslStatus: "active" })).toBe("failed");
    expect(dnsStatusFor({ hostnameStatus: "active", sslStatus: "validation_timed_out" })).toBe(
      "failed",
    );
  });
});

describe("domains routes", () => {
  it("lists available domains without signing in", async () => {
    const h = makeHarness();
    const r = await h.call("GET", "/api/sites/available-domains");
    expect(r.status).toBe(200);
    expect(r.data).toEqual({ domains: ["agenticpages.test"] });
  });

  it("only the owner (or an admin) can see or change a site's domains; others get 404", async () => {
    const h = makeHarness();
    const owner = await h.user();
    const other = await h.user();
    const admin = await h.user("admin@example.com");
    const site = await seedSite(h, owner.user.id);
    expect((await h.call("GET", `/api/sites/${site.id}/domains`, { key: owner.key })).status).toBe(
      200,
    );
    expect((await h.call("GET", `/api/sites/${site.id}/domains`, { key: admin.key })).status).toBe(
      200,
    );
    for (const [m, p, json] of [
      ["GET", `/api/sites/${site.id}/domains`, undefined],
      ["POST", `/api/sites/${site.id}/domains`, { name: "mine" }],
      ["POST", `/api/sites/${site.id}/domains/verify`, undefined],
      ["DELETE", `/api/sites/${site.id}/domains/dm_x`, undefined],
    ] as const) {
      expect((await h.call(m, p, { key: other.key, json })).status, `${m} ${p}`).toBe(404);
    }
    expect((await h.call("GET", `/api/sites/${site.id}/domains`)).status).toBe(401);
  });

  it("every request is live at once, with no approval step", async () => {
    const h = makeHarness();
    const owner = await h.user();
    const site = await seedSite(h, owner.user.id);
    const mine = await h.call("POST", `/api/sites/${site.id}/domains`, {
      key: owner.key,
      json: { name: "handbook" },
    });
    expect(mine.status).toBe(201);
    expect(mine.data.domain).toMatchObject({
      hostname: "handbook.agenticpages.test",
      type: "organization",
      approvalStatus: "approved",
      dnsStatus: "active",
    });
  });

  it("has no approvals API; a request left from the old approval step is not checked and can be removed", async () => {
    const h = makeHarness();
    const owner = await h.user();
    const admin = await h.user("admin@example.com");
    const site = await seedSite(h, owner.user.id, "mysite");
    expect((await h.call("GET", "/api/admin/approvals", { key: admin.key })).status).toBe(404);
    await h.db.insert(domains).values({
      id: "dm_oldpending00001",
      siteId: site.id,
      subdomain: "old",
      domain: "example.com",
      hostname: "old.example.com",
      type: "custom",
      dnsStatus: "pending_dns",
      approvalStatus: "pending_approval",
      requestedBy: owner.user.id,
    });
    const verified = await h.call("POST", `/api/sites/${site.id}/domains/verify`, {
      key: owner.key,
    });
    expect(verified.data.domains).toEqual([
      expect.objectContaining({
        id: "dm_oldpending00001",
        approvalStatus: "pending_approval",
        dnsStatus: "pending_dns",
      }),
    ]);
    expect(
      (
        await h.call("DELETE", `/api/sites/${site.id}/domains/dm_oldpending00001`, {
          key: owner.key,
        })
      ).status,
    ).toBe(200);
    expect(await h.db.select().from(domains).where(eq(domains.id, "dm_oldpending00001"))).toEqual(
      [],
    );
  });

  it("refuses taken, reserved and site names; a removed name can be asked for again", async () => {
    const h = makeHarness();
    const owner = await h.user();
    const site = await seedSite(h, owner.user.id, "taken-site");
    const add = (name: string) =>
      h.call("POST", `/api/sites/${site.id}/domains`, { key: owner.key, json: { name } });
    expect((await add("app")).status).toBe(400);
    expect((await add("taken-site")).data.error.code).toBe("domain_taken");
    const first = await add("alpha");
    expect(first.status).toBe(201);
    expect((await add("alpha")).data.error.code).toBe("domain_taken");
    expect(
      (
        await h.call("DELETE", `/api/sites/${site.id}/domains/${first.data.domain.id}`, {
          key: owner.key,
        })
      ).status,
    ).toBe(200);
    const again = await add("alpha");
    expect(again.status).toBe(201);
    expect(
      await h.db.select().from(domains).where(eq(domains.hostname, "alpha.agenticpages.test")),
    ).toHaveLength(1);
  });

  it(`a site holds at most ${MAX_DOMAINS_PER_SITE} domains`, async () => {
    const h = makeHarness();
    const admin = await h.user("admin@example.com");
    const site = await seedSite(h, admin.user.id);
    for (let i = 0; i < MAX_DOMAINS_PER_SITE; i++) {
      expect(
        (
          await h.call("POST", `/api/sites/${site.id}/domains`, {
            key: admin.key,
            json: { name: `name-${i}x` },
          })
        ).status,
      ).toBe(201);
    }
    const over = await h.call("POST", `/api/sites/${site.id}/domains`, {
      key: admin.key,
      json: { name: "one-too-many" },
    });
    expect(over.status).toBe(409);
    expect(over.data.error.code).toBe("domain_limit");
    const list = await h.call("GET", `/api/sites/${site.id}/domains`, { key: admin.key });
    expect(list.data).toMatchObject({
      maxDomains: MAX_DOMAINS_PER_SITE,
      cnameTarget: "edge.agenticpages.test",
    });
  });

  it("cannot remove a domain of another site", async () => {
    const h = makeHarness();
    const admin = await h.user("admin@example.com");
    const one = await seedSite(h, admin.user.id);
    const two = await seedSite(h, admin.user.id);
    const d = (
      await h.call("POST", `/api/sites/${one.id}/domains`, {
        key: admin.key,
        json: { name: "alpha" },
      })
    ).data.domain;
    expect(
      (await h.call("DELETE", `/api/sites/${two.id}/domains/${d.id}`, { key: admin.key })).status,
    ).toBe(404);
  });
});

describe("custom domains in simulate mode", () => {
  it("walks pending_dns -> pending_cert -> active, then is removed", async () => {
    const h = makeHarness();
    const owner = await h.user();
    const site = await seedSite(h, owner.user.id);

    const added = await h.call("POST", `/api/sites/${site.id}/domains`, {
      key: owner.key,
      json: { fqdn: "Docs.Example.com" },
    });
    expect(added.data.domain).toMatchObject({
      hostname: "docs.example.com",
      type: "custom",
      dnsStatus: "pending_dns",
      approvalStatus: "approved",
    });
    expect(added.data.domain.dnsRecords[0]).toEqual({
      type: "CNAME",
      name: "docs.example.com",
      value: "edge.agenticpages.test",
    });
    expect((await h.db.select().from(domains))[0]!.cfHostnameId).toMatch(/^sim_/);
    const id = added.data.domain.id;

    const states: string[] = [];
    for (let i = 0; i < 4; i++) {
      const v = await h.call("POST", `/api/sites/${site.id}/domains/verify`, { key: owner.key });
      expect(v.status).toBe(200);
      states.push(v.data.domains[0].dnsStatus);
    }
    expect(states).toEqual(["pending_dns", "pending_cert", "active", "active"]);

    expect(
      (await h.call("DELETE", `/api/sites/${site.id}/domains/${id}`, { key: owner.key })).status,
    ).toBe(200);
    expect(await h.db.select().from(domains)).toHaveLength(0);
  });

  it("an admin's custom domain starts at Cloudflare at once", async () => {
    const h = makeHarness();
    const admin = await h.user("admin@example.com");
    const site = await seedSite(h, admin.user.id);
    const r = await h.call("POST", `/api/sites/${site.id}/domains`, {
      key: admin.key,
      json: { fqdn: "www.example.org" },
    });
    expect(r.data.domain).toMatchObject({
      approvalStatus: "approved",
      dnsStatus: "pending_dns",
      sslStatus: "initializing",
    });
  });
});

describe("real mode (Cloudflare calls mocked)", () => {
  const real = { SAAS_MODE: "live", CF_SAAS_TOKEN: "t-secret", CF_ZONE_ID: "zone1" } as const;

  it("is not available without a token", async () => {
    const h = makeHarness({ SAAS_MODE: "live" });
    const admin = await h.user("admin@example.com");
    const site = await seedSite(h, admin.user.id);
    const r = await h.call("POST", `/api/sites/${site.id}/domains`, {
      key: admin.key,
      json: { fqdn: "x.example.com" },
    });
    expect(r.status).toBe(503);
    expect(r.data.error.code).toBe("saas_not_configured");
    expect(await h.db.select().from(domains)).toHaveLength(0);
  });

  it("creates the hostname, saves nothing when Cloudflare refuses, and refuses names that already have DNS", async () => {
    const h = makeHarness(real);
    const admin = await h.user("admin@example.com");
    const site = await seedSite(h, admin.user.id);
    const seen: string[] = [];
    const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const mock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      seen.push(
        `${init?.method ?? "GET"} ${u.replace("https://api.cloudflare.com/client/v4", "")}`,
      );
      if (u.includes("/dns_records")) {
        return respond({
          success: true,
          result: u.includes("name=taken.agenticpages.test") ? [{ id: "r" }] : [],
        });
      }
      if (init?.method === "POST" && String(init.body).includes("bad.example.com")) {
        return respond(
          { success: false, errors: [{ message: "Duplicate custom hostname found" }] },
          400,
        );
      }
      if (init?.method === "POST") {
        return respond({
          success: true,
          result: {
            id: "cf1",
            status: "pending",
            ssl: { status: "pending_validation" },
            ownership_verification: {
              type: "txt",
              name: "_cf-custom-hostname.x.example.com",
              value: "abc",
            },
          },
        });
      }
      return respond({ success: true, result: {} });
    });
    vi.stubGlobal("fetch", mock);
    try {
      const bad = await h.call("POST", `/api/sites/${site.id}/domains`, {
        key: admin.key,
        json: { fqdn: "bad.example.com" },
      });
      expect(bad.status).toBe(502);
      expect(bad.data.error.code).toBe("saas_error");
      const ok = await h.call("POST", `/api/sites/${site.id}/domains`, {
        key: admin.key,
        json: { fqdn: "x.example.com" },
      });
      expect(ok.status).toBe(201);
      expect(ok.data.domain.dnsRecords).toEqual([
        { type: "CNAME", name: "x.example.com", value: "edge.agenticpages.test" },
        { type: "TXT", name: "_cf-custom-hostname.x.example.com", value: "abc" },
      ]);
      expect(await h.db.select().from(domains)).toHaveLength(1);
      const taken = await h.call("POST", `/api/sites/${site.id}/domains`, {
        key: admin.key,
        json: { name: "taken" },
      });
      expect(taken.data.error.code).toBe("domain_taken");
      expect(seen.some((s) => s.startsWith("POST /zones/zone1/custom_hostnames"))).toBe(true);
      // The token is sent but never returned.
      expect(JSON.stringify(ok.data)).not.toContain("t-secret");

      const id = ok.data.domain.id;
      await h.call("DELETE", `/api/sites/${site.id}/domains/${id}`, { key: admin.key });
      expect(seen).toContain("DELETE /zones/zone1/custom_hostnames/cf1");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the domain when Cloudflare can't delete it", async () => {
    const h = makeHarness(real);
    const admin = await h.user("admin@example.com");
    const site = await seedSite(h, admin.user.id);
    const ok = new Response(
      JSON.stringify({
        success: true,
        result: { id: "cf2", status: "pending", ssl: { status: "initializing" } },
      }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ok.clone()),
    );
    const added = await h.call("POST", `/api/sites/${site.id}/domains`, {
      key: admin.key,
      json: { fqdn: "y.example.com" },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    try {
      const r = await h.call("DELETE", `/api/sites/${site.id}/domains/${added.data.domain.id}`, {
        key: admin.key,
      });
      expect(r.status).toBe(502);
      expect(await h.db.select().from(domains)).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

it("reserves one custom address before contact with the provider", async () => {
  const h = makeHarness();
  const u = await h.user();
  const site = await seedSite(h, u.user.id);
  const results = await Promise.all(
    ["alpha", "beta"].map((name) =>
      h.call("POST", `/api/sites/${site.id}/domains`, {
        key: u.key,
        json: { fqdn: `${name}.example.org` },
      }),
    ),
  );
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  expect(await h.db.select().from(domains)).toHaveLength(1);
});
