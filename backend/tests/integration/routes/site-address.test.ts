import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { domains, sites } from "../../../db/schema";
import type { Fields } from "../../support/read-response";
import { createSitesFixture } from "../../support/sites-fixture";
import { addDomain, seedSite } from "../../support/testkit";

it("keeps the platform address until the approved custom domain has active DNS and HTTPS without errors", async () => {
  const { h: harness, owner } = await createSitesFixture();
  const { site } = await seedSite(harness, { ownerEmail: owner.user.email });
  const readResource = async (): Promise<Fields["site"]> =>
    (await harness.get(`/api/sites/${site.id}`, { key: owner.key })).field("site");
  const base = "https://acme.agenticpages.test";
  expect(await readResource()).toMatchObject({ activeDomainUrl: base, hasHomePage: true });
  await addDomain(harness, site.id, { hostname: "docs.example.org", sslStatus: "pending" });
  const updateSettings = async (change: Partial<typeof domains.$inferInsert>): Promise<void> => {
    await harness.db.update(domains).set(change).where(eq(domains.siteId, site.id));
  };
  expect((await readResource()).activeDomainUrl).toBe(base);
  await updateSettings({ sslStatus: "active", verificationErrors: '{"errors":["invalid"]}' });
  expect((await readResource()).activeDomainUrl).toBe(base);
  await updateSettings({ verificationErrors: null, dnsStatus: "pending_dns" });
  expect((await readResource()).activeDomainUrl).toBe(base);
  await updateSettings({ dnsStatus: "active", approvalStatus: "pending_approval" });
  expect((await readResource()).activeDomainUrl).toBe(base);
  await updateSettings({ approvalStatus: "approved" });
  expect(await readResource()).toMatchObject({
    activeDomainUrl: "https://docs.example.org",
    url: base,
    viewerUrl: base,
  });
  await updateSettings({ deletedByUser: true });
  expect((await readResource()).activeDomainUrl).toBe(base);
  await harness.db.update(sites).set({ archivedAt: new Date() }).where(eq(sites.id, site.id));
  expect((await readResource()).activeDomainUrl).toBeNull();
});

it("checks the actual default page or root fallback independently of the domain", async () => {
  const { h: harness, owner, create } = await createSitesFixture();
  const readResource = async (id: string): Promise<Fields["site"]> =>
    (await harness.get(`/api/sites/${id}`, { key: owner.key })).field("site");
  expect(await readResource((await create(owner.key)).id)).toMatchObject({
    activeDomainUrl: null,
    hasHomePage: false,
  });
  const { site } = await seedSite(harness, {
    ownerEmail: owner.user.email,
    files: { "data.json": "{}" },
    defaultPage: "missing.html",
  });
  expect(await readResource(site.id)).toMatchObject({
    activeDomainUrl: "https://acme.agenticpages.test",
    hasHomePage: false,
  });
  const fallback = await seedSite(harness, {
    ownerEmail: owner.user.email,
    subdomain: "fallback",
    defaultPage: null,
  });
  expect((await readResource(fallback.site.id)).hasHomePage).toBe(true);
  const nested = await seedSite(harness, {
    ownerEmail: owner.user.email,
    subdomain: "nested",
    files: { "a/start.html": "ok" },
    defaultPage: "a/start.html",
  });
  expect((await readResource(nested.site.id)).hasHomePage).toBe(true);
});
