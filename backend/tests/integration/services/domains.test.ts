import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { domains } from "../../../db/schema";
import { parseFqdn, resolveRequest } from "../../../lib/services/domains";
import { dnsStatusFor } from "../../../lib/services/saas";
import { makeHarness } from "../../support/harness";
import { seedSite } from "../../support/test-seed";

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
it("lists available domains without signing in", async () => {
  const harness = makeHarness();
  const response = await harness.get("/api/sites/available-domains");
  expect(response.status).toBe(200);
  expect(response.data).toEqual({ domains: ["agenticpages.test"] });
});

it("only the owner (or an admin) can see or change a site's domains; others get 404", async () => {
  const harness = makeHarness();
  const owner = await harness.user();
  const other = await harness.user();
  const admin = await harness.user("admin@example.com");
  const site = await seedSite(harness, owner.user.id);
  expect((await harness.get(`/api/sites/${site.id}/domains`, { key: owner.key })).status).toBe(200);
  expect((await harness.get(`/api/sites/${site.id}/domains`, { key: admin.key })).status).toBe(200);
  for (const [method, requestPath, json] of [
    ["GET", `/api/sites/${site.id}/domains`, undefined],
    ["POST", `/api/sites/${site.id}/domains`, { name: "mine" }],
    ["POST", `/api/sites/${site.id}/domains/verify`, undefined],
    ["DELETE", `/api/sites/${site.id}/domains/dm_x`, undefined],
  ] as const) {
    expect(
      (await harness.call(method, requestPath, { key: other.key, json })).status,
      `${method} ${requestPath}`,
    ).toBe(404);
  }
  expect((await harness.get(`/api/sites/${site.id}/domains`)).status).toBe(401);
});

it("every request is live at once, with no approval step", async () => {
  const harness = makeHarness();
  const owner = await harness.user();
  const site = await seedSite(harness, owner.user.id);
  const mine = await harness.post(`/api/sites/${site.id}/domains`, {
    key: owner.key,
    json: { name: "handbook" },
  });
  expect(mine.status).toBe(201);
  expect(mine.field("domain")).toMatchObject({
    hostname: "handbook.agenticpages.test",
    type: "organization",
    approvalStatus: "approved",
    dnsStatus: "active",
  });
});

it("has no approvals API; a request left from the old approval step is not checked and can be removed", async () => {
  const harness = makeHarness();
  const owner = await harness.user();
  const admin = await harness.user("admin@example.com");
  const site = await seedSite(harness, owner.user.id, "mysite");
  expect((await harness.get("/api/admin/approvals", { key: admin.key })).status).toBe(404);
  await harness.db.insert(domains).values({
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
  const verified = await harness.post(`/api/sites/${site.id}/domains/verify`, {
    key: owner.key,
  });
  expect(verified.field("domains")).toEqual([
    expect.objectContaining({
      id: "dm_oldpending00001",
      approvalStatus: "pending_approval",
      dnsStatus: "pending_dns",
    }),
  ]);
  expect(
    (
      await harness.delete(`/api/sites/${site.id}/domains/dm_oldpending00001`, {
        key: owner.key,
      })
    ).status,
  ).toBe(200);
  expect(
    await harness.db.select().from(domains).where(eq(domains.id, "dm_oldpending00001")),
  ).toEqual([]);
});
