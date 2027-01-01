import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { siteShares, sites, viewerActivity } from "../../../db/schema";
import type { TestResponse, TestUser, Harness } from "../../support/harness";
import type { Fields } from "../../support/read-response";
import { createSitesFixture } from "../../support/sites-fixture";

describe("access level", () => {
  it("changes the level and signs viewers out only when it changed", async () => {
    const {
      h: harness,
      owner,
      create,
      h: { db },
    } = await createSitesFixture();
    const site = await create(owner.key);
    const epoch = async (): Promise<number> =>
      (await db.select().from(sites).where(eq(sites.id, site.id)))[0]!.viewerEpoch;
    const before = await epoch();
    // New pages start private.
    expect(
      (
        await harness.patch(`/api/sites/${site.id}/access`, {
          key: owner.key,
          json: { accessLevel: "private" },
        })
      ).field("site").accessLevel,
    ).toBe("private");
    expect(await epoch()).toBe(before);
    expect(
      (
        await harness.patch(`/api/sites/${site.id}/access`, {
          key: owner.key,
          json: { accessLevel: "public" },
        })
      ).field("site").accessLevel,
    ).toBe("public");
    expect(await epoch()).toBe(before + 1);
    expect(
      (
        await harness.patch(`/api/sites/${site.id}/access`, {
          key: owner.key,
          json: { accessLevel: "secret" },
        })
      ).status,
    ).toBe(400);
  });
});

async function shareWithFriend(): Promise<{
  harness: Harness;
  owner: TestUser;
  other: TestUser;
  site: Fields["site"];
  add: TestResponse;
}> {
  const { h: harness, owner, other, create } = await createSitesFixture();
  const site = await create(owner.key, { subdomain: "shared-site" });
  await harness.patch(`/api/sites/${site.id}/access`, {
    key: owner.key,
    json: { accessLevel: "private" },
  });
  const add = await harness.post(`/api/sites/${site.id}/shares`, {
    key: owner.key,
    json: { email: "Friend@Example.COM" },
  });
  expect(add.status).toBe(201);
  expect(add.field("share").email).toBe("friend@example.com");
  expect(
    (
      await harness.post(`/api/sites/${site.id}/shares`, {
        key: owner.key,
        json: { email: "friend@example.com" },
      })
    ).field("error").code,
  ).toBe("already_shared");
  expect(
    (
      await harness.post(`/api/sites/${site.id}/shares`, {
        key: owner.key,
        json: { email: "nope" },
      })
    ).status,
  ).toBe(400);
  return { harness, owner, other, site, add };
}
describe("shares", () => {
  it("adds, lists and removes emails; duplicates conflict; removal signs viewers out", async () => {
    const { harness, owner, other, site, add } = await shareWithFriend();
    const { db } = harness;
    expect(
      (await harness.get(`/api/sites/${site.id}/shares`, { key: owner.key })).field("shares"),
    ).toHaveLength(1);
    expect(
      (
        await harness.delete(`/api/sites/${site.id}/shares/${add.field("share").id}`, {
          key: other.key,
        })
      ).status,
    ).toBe(404);
    const epoch = (await db.select().from(sites).where(eq(sites.id, site.id)))[0]!.viewerEpoch;
    expect(
      (
        await harness.delete(`/api/sites/${site.id}/shares/${add.field("share").id}`, {
          key: owner.key,
        })
      ).data,
    ).toEqual({ ok: true });
    expect((await db.select().from(sites).where(eq(sites.id, site.id)))[0]!.viewerEpoch).toBe(
      epoch + 1,
    );
    expect(await db.select().from(siteShares)).toHaveLength(0);
    expect(
      (
        await harness.delete(`/api/sites/${site.id}/shares/${add.field("share").id}`, {
          key: owner.key,
        })
      ).status,
    ).toBe(404);
  });
});

describe("viewers", () => {
  it("lists one row per email with the latest site; scoped to own sites", async () => {
    const {
      h: harness,
      owner,
      other,
      admin,
      create,
      h: { db },
    } = await createSitesFixture();
    const first = await create(owner.key, { subdomain: "viewed-a" });
    const second = await create(owner.key, { subdomain: "viewed-b" });
    const c = await create(other.key, { subdomain: "viewed-c" });
    await db.insert(viewerActivity).values([
      { id: "va_1", email: "x@x.com", siteId: first.id, verifiedAt: new Date(1000) },
      { id: "va_2", email: "x@x.com", siteId: second.id, verifiedAt: new Date(5000) },
      { id: "va_3", email: "y@x.com", siteId: first.id, verifiedAt: new Date(3000) },
      { id: "va_4", email: "z@x.com", siteId: c.id, verifiedAt: new Date(9000) },
    ]);
    const res = await harness.get("/api/viewers", { key: owner.key });
    expect(res.field("page").total).toBe(2);
    expect(res.field("viewers").map((v) => v.email)).toEqual(["x@x.com", "y@x.com"]);
    expect(res.field("viewers")[0]).toMatchObject({
      siteCount: 2,
      lastSite: { id: second.id, host: "viewed-b.agenticpages.test" },
      lastVerifiedAt: new Date(5000).toISOString(),
    });
    expect((await harness.get("/api/viewers", { key: admin.key })).field("page").total).toBe(3);
    expect(
      (await harness.get("/api/viewers?limit=1&page=2", { key: owner.key })).field("viewers"),
    ).toHaveLength(1);
  });
});
