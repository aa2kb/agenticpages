import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { domains } from "../../../db/schema";
import { MAX_DOMAINS_PER_SITE } from "../../../lib/services/domains";
import type { TestResponse } from "../../support/harness";
import { makeHarness } from "../../support/harness";
import { required } from "../../support/required";
import { sortedCopy } from "../../support/sorted-copy";
import { seedSite } from "../../support/test-seed";

it("refuses taken, reserved and site names; a removed name can be asked for again", async () => {
  const harness = makeHarness();
  const owner = await harness.user();
  const site = await seedSite(harness, owner.user.id, "taken-site");
  const addDomain = (name: string): Promise<TestResponse> =>
    harness.post(`/api/sites/${site.id}/domains`, { key: owner.key, json: { name } });
  expect((await addDomain("app")).status).toBe(400);
  expect((await addDomain("taken-site")).field("error").code).toBe("domain_taken");
  const first = await addDomain("alpha");
  expect(first.status).toBe(201);
  expect((await addDomain("alpha")).field("error").code).toBe("domain_taken");
  expect(
    (
      await harness.delete(`/api/sites/${site.id}/domains/${first.field("domain").id}`, {
        key: owner.key,
      })
    ).status,
  ).toBe(200);
  const again = await addDomain("alpha");
  expect(again.status).toBe(201);
  expect(
    await harness.db.select().from(domains).where(eq(domains.hostname, "alpha.agenticpages.test")),
  ).toHaveLength(1);
});

it(`a site holds at most ${MAX_DOMAINS_PER_SITE} domains`, async () => {
  const harness = makeHarness();
  const admin = await harness.user("admin@example.com");
  const site = await seedSite(harness, admin.user.id);
  for (let i = 0; i < MAX_DOMAINS_PER_SITE; i++) {
    expect(
      (
        await harness.post(`/api/sites/${site.id}/domains`, {
          key: admin.key,
          json: { name: `name-${i}x` },
        })
      ).status,
    ).toBe(201);
  }
  const over = await harness.post(`/api/sites/${site.id}/domains`, {
    key: admin.key,
    json: { name: "one-too-many" },
  });
  expect(over.status).toBe(409);
  expect(over.field("error").code).toBe("domain_limit");
  const list = await harness.get(`/api/sites/${site.id}/domains`, { key: admin.key });
  expect(list.data).toMatchObject({
    maxDomains: MAX_DOMAINS_PER_SITE,
    cnameTarget: "edge.agenticpages.test",
  });
});

it("cannot remove a domain of another site", async () => {
  const harness = makeHarness();
  const admin = await harness.user("admin@example.com");
  const one = await seedSite(harness, admin.user.id);
  const two = await seedSite(harness, admin.user.id);
  const domain = (
    await harness.post(`/api/sites/${one.id}/domains`, {
      key: admin.key,
      json: { name: "alpha" },
    })
  ).field("domain");
  expect(
    (await harness.delete(`/api/sites/${two.id}/domains/${domain.id}`, { key: admin.key })).status,
  ).toBe(404);
});
it("walks pending_dns -> pending_cert -> active, then is removed", async () => {
  const harness = makeHarness();
  const owner = await harness.user();
  const site = await seedSite(harness, owner.user.id);

  const added = await harness.post(`/api/sites/${site.id}/domains`, {
    key: owner.key,
    json: { fqdn: "Docs.Example.com" },
  });
  expect(added.field("domain")).toMatchObject({
    hostname: "docs.example.com",
    type: "custom",
    dnsStatus: "pending_dns",
    approvalStatus: "approved",
  });
  expect(added.field("domain").dnsRecords[0]).toEqual({
    type: "CNAME",
    name: "docs.example.com",
    value: "edge.agenticpages.test",
  });
  expect((await harness.db.select().from(domains))[0]!.cfHostnameId).toMatch(/^sim_/);
  const id = added.field("domain").id;

  const states: string[] = [];
  for (let i = 0; i < 4; i++) {
    const uploaded = await harness.post(`/api/sites/${site.id}/domains/verify`, {
      key: owner.key,
    });
    expect(uploaded.status).toBe(200);
    states.push(required(uploaded.field("domains")[0]).dnsStatus);
  }
  expect(states).toEqual(["pending_dns", "pending_cert", "active", "active"]);

  expect(
    (await harness.delete(`/api/sites/${site.id}/domains/${id}`, { key: owner.key })).status,
  ).toBe(200);
  expect(await harness.db.select().from(domains)).toHaveLength(0);
});

it("an admin's custom domain starts at Cloudflare at once", async () => {
  const harness = makeHarness();
  const admin = await harness.user("admin@example.com");
  const site = await seedSite(harness, admin.user.id);
  const response = await harness.post(`/api/sites/${site.id}/domains`, {
    key: admin.key,
    json: { fqdn: "www.example.org" },
  });
  expect(response.field("domain")).toMatchObject({
    approvalStatus: "approved",
    dnsStatus: "pending_dns",
    sslStatus: "initializing",
  });
});
it("reserves one custom address before contact with the provider", async () => {
  const harness = makeHarness();
  const account = await harness.user();
  const site = await seedSite(harness, account.user.id);
  const results = await Promise.all(
    ["alpha", "beta"].map((name) =>
      harness.post(`/api/sites/${site.id}/domains`, {
        key: account.key,
        json: { fqdn: `${name}.example.org` },
      }),
    ),
  );
  expect(sortedCopy(results.map((r) => r.status))).toEqual([201, 409]);
  expect(await harness.db.select().from(domains)).toHaveLength(1);
});
