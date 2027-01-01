import { eq } from "drizzle-orm";
import { it, expect } from "vitest";

import { sites } from "../../../db/schema";
import { createMeasurementFixture } from "../../support/measurement-fixture";
import { sortedCopy } from "../../support/sorted-copy";
import { seedSite } from "../../support/testkit";

it("keeps viewer opens separate, filters sites and fills empty UTC days", async () => {
  const { h: harness, site, dashboard, metric } = await createMeasurementFixture();
  const { pageViewDays, comments } = await import("../../../db/schema");
  const day = new Date().toISOString().slice(0, 10);
  await harness.db.insert(pageViewDays).values([
    { siteId: site.id, visitor: "v", known: true, views: 4, day },
    { siteId: site.id, visitor: "x", known: false, views: 3, day },
  ]);
  await harness.db
    .insert(comments)
    .values({ siteId: site.id, id: "open", authorEmail: "a@example.org", body: "Test" });
  expect((await metric("visits")).data).toEqual({
    source: "viewer",
    items: [{ id: site.id, visits: 7 }],
  });
  const days = Array.from({ length: 29 }, () => 0);
  expect((await metric("daily")).field("items")[0]?.daily).toEqual([...days, 7]);
  expect((await metric("clicks")).field("items")[0]?.clicks).toBeNull();
  expect((await metric("clicked-views")).field("items")[0]).toEqual({
    id: site.id,
    clickedViews: null,
    views: null,
  });
  const series = (await dashboard("days=90&limit=100")).body("traffic");
  expect(series).toMatchObject({
    source: "viewer",
    previous: null,
    total: { views: 7, matched: 4, clicks: null },
  });
  expect(series.items).toHaveLength(90);
  expect(series.items[0]?.views).toBe(0);
  expect((await dashboard("group=threads")).field("items")[0]).toMatchObject({
    openThreads: 1,
    views: 7,
  });
  expect((await dashboard("group=site&q=nomatch")).field("items")).toEqual([]);
  expect((await dashboard("source=measured")).field("total").views).toBe(0);
});

it("pages tied sites once, scopes filters and omits sites outside the workspace", async () => {
  const { h: harness, site, dashboard } = await createMeasurementFixture();
  const other = (await seedSite(harness, { subdomain: "second" })).site;
  await seedSite(harness, { subdomain: "outside" });
  const [assigned] = await harness.db.select().from(sites).where(eq(sites.id, site.id));
  await harness.db
    .update(sites)
    .set({ workspaceId: assigned?.workspaceId ?? null, kind: "app" })
    .where(eq(sites.id, other.id));
  const first = (await dashboard("group=site&limit=1")).body("traffic");
  expect(first.nextCursor).toMatch(/.+/);
  const next = (await dashboard(`group=site&limit=1&cursor=${first.nextCursor}`)).body("traffic");
  expect(next.nextCursor).toBeNull();
  expect([first.items[0]?.key, next.items[0]?.key]).toEqual(sortedCopy([site.id, other.id]));
  expect((await dashboard("group=site&kind=app")).field("items").map((i) => i.key)).toEqual([
    other.id,
  ]);
  expect((await dashboard(`group=site&kind=app&cursor=${first.nextCursor}`)).status).toBe(400);
});
