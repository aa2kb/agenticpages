import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { sites, viewerActivity } from "../../../db/schema";
import { createSitesFixture } from "../../support/sites-fixture";
import { sortedCopy } from "../../support/sorted-copy";

it("gives owners and admins the site, everyone else the same 404 as a missing one", async () => {
  const { h: harness, owner, other, admin, create } = await createSitesFixture();
  const site = await create(owner.key, { name: "Mine" });
  expect((await harness.get(`/api/sites/${site.id}`, { key: owner.key })).field("site").id).toBe(
    site.id,
  );
  expect((await harness.get(`/api/sites/${site.id}`, { key: admin.key })).status).toBe(200);
  const foreign = await harness.get(`/api/sites/${site.id}`, { key: other.key });
  const missing = await harness.get("/api/sites/st_doesnotexist0000", { key: other.key });
  expect(foreign.status).toBe(404);
  expect(foreign.field("error").requestId).toMatch(/^req_/);
  expect({ ...foreign.field("error"), requestId: undefined }).toEqual({
    ...missing.field("error"),
    requestId: undefined,
  });
  for (const [method, path, json] of [
    ["PATCH", `/api/sites/${site.id}`, { name: "x" }],
    ["DELETE", `/api/sites/${site.id}`, undefined],
    ["PATCH", `/api/sites/${site.id}/access`, { accessLevel: "private" }],
    ["GET", `/api/sites/${site.id}/shares`, undefined],
    ["POST", `/api/sites/${site.id}/versions`, undefined],
    ["GET", `/api/sites/${site.id}/versions`, undefined],
  ] as const) {
    expect(
      (await harness.call(method, path, { key: other.key, json })).status,
      `${method} ${path}`,
    ).toBe(404);
  }
});

it("updates name, description and analytics, and keeps the address", async () => {
  const { h: harness, owner, create } = await createSitesFixture();
  const site = await create(owner.key, { name: "Old", subdomain: "keep-me" });
  const res = await harness.patch(`/api/sites/${site.id}`, {
    key: owner.key,
    json: { name: "New", description: "Hello", analyticsEnabled: false },
  });
  expect(res.field("site")).toMatchObject({
    name: "New",
    description: "Hello",
    analyticsEnabled: false,
    subdomain: "keep-me",
  });
  const cleared = await harness.patch(`/api/sites/${site.id}`, {
    key: owner.key,
    json: { description: null },
  });
  expect(cleared.field("site").description).toBeNull();
  expect((await harness.patch(`/api/sites/${site.id}`, { key: owner.key, json: {} })).status).toBe(
    400,
  );
});

it("soft deletes: the site disappears and the address stays used", async () => {
  const {
    h: harness,
    owner,
    create,
    h: { db },
  } = await createSitesFixture();
  const site = await create(owner.key);
  expect((await harness.delete(`/api/sites/${site.id}`, { key: owner.key })).data).toEqual({
    ok: true,
  });
  expect((await harness.get(`/api/sites/${site.id}`, { key: owner.key })).status).toBe(404);
  expect((await harness.get("/api/sites", { key: owner.key })).field("sites")).toHaveLength(0);
  const [row] = await db.select().from(sites).where(eq(sites.id, site.id));
  expect(row?.status).toBe("deleted");
});

it("lets other routes answer fixed paths under /api/sites/", async () => {
  const { h: harness, owner } = await createSitesFixture();
  const res = await harness.get("/api/sites/available-domains", { key: owner.key });
  expect(res.status).toBe(200);
});
describe("list", () => {
  it("lists only your own sites, newest first, with paging", async () => {
    const { h: harness, owner, other, create } = await createSitesFixture();
    for (let i = 0; i < 3; i++) await create(owner.key, { subdomain: `site-num-${i}` });
    await create(other.key, { subdomain: "someone-elses" });
    const page1 = await harness.get("/api/sites?limit=2&page=1", { key: owner.key });
    expect(page1.field("sites")).toHaveLength(2);
    expect(page1.field("page")).toEqual({ total: 3, page: 1, limit: 2, pages: 2 });
    const page2 = await harness.get("/api/sites?limit=2&page=2", { key: owner.key });
    expect(page2.field("sites")).toHaveLength(1);
    expect((await harness.get("/api/sites?limit=500", { key: owner.key })).status).toBe(400);
  });

  it("lets only admins pass all=true", async () => {
    const { h: harness, owner, other, admin, create } = await createSitesFixture();
    await create(owner.key, { subdomain: "owner-site" });
    await create(other.key, { subdomain: "other-site" });
    expect((await harness.get("/api/sites?all=true", { key: owner.key })).status).toBe(403);
    expect((await harness.get("/api/sites?all=true", { key: admin.key })).field("page").total).toBe(
      2,
    );
    expect((await harness.get("/api/sites", { key: admin.key })).field("page").total).toBe(0);
  });
});

describe("links and reserved names", () => {
  it("shows links with owner and viewer counts; admins see every site", async () => {
    const {
      h: harness,
      owner,
      other,
      admin,
      create,
      h: { db },
    } = await createSitesFixture();
    const mine = await create(owner.key, { subdomain: "linked-one" });
    await create(other.key, { subdomain: "linked-two" });
    await db.insert(viewerActivity).values([
      { id: "va_1", email: "a@x.com", siteId: mine.id },
      { id: "va_2", email: "a@x.com", siteId: mine.id },
      { id: "va_3", email: "b@x.com", siteId: mine.id },
    ]);
    const res = await harness.get("/api/sites/links", { key: owner.key });
    expect(res.field("links")).toHaveLength(1);
    expect(res.field("links")[0]).toMatchObject({
      id: mine.id,
      ownerEmail: "owner@example.com",
      viewerCount: 2,
      url: "https://linked-one.agenticpages.test",
    });
    expect((await harness.get("/api/sites/links", { key: admin.key })).field("page").total).toBe(2);
  });

  it("lists reserved names without signing in", async () => {
    const { h: harness } = await createSitesFixture();
    const res = await harness.get("/api/sites/reserved-subdomains");
    expect(res.status).toBe(200);
    expect(res.field("reserved")).toContain("www");
    expect(res.field("reserved")).toEqual(sortedCopy(res.field("reserved")));
  });
});
