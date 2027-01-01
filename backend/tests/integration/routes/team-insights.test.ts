import { expect, it } from "vitest";

import { pageViewDays, pageVisits } from "../../../db/schema";
import type { TestResponse, Harness } from "../../support/harness";
import type { Bodies, Fields } from "../../support/read-response";
import { team } from "../../support/team-fixture";

const anyString: unknown = expect.any(String);
type CheckTrafficOptions = {
  harness: Harness;
  site: Fields["site"];
  getResource: (query: string, key?: string) => Promise<TestResponse>;
};
async function checkTraffic({
  harness,
  site,
  getResource,
}: CheckTrafficOptions): Promise<Bodies["stats"]> {
  const lastAt = new Date();
  await harness.db.insert(pageVisits).values(
    Array.from({ length: 51 }, (_, i) => ({
      siteId: site.id,
      email: `reader${String(i).padStart(2, "0")}@example.org`,
      lastAt,
      views: i + 1,
    })),
  );
  const day = (offset: number): string =>
    new Date(lastAt.getTime() - offset * 86_400_000).toISOString().slice(0, 10);
  await harness.db.insert(pageViewDays).values(
    [0, 1, 9].map((count) => ({
      siteId: site.id,
      day: day(count),
      visitor: "same",
      views: 3,
    })),
  );
  const combined = (await getResource("?days=7")).body("stats");
  expect(combined.readers).toHaveLength(50);
  expect(combined).not.toHaveProperty("page");
  const traffic = await getResource("?section=traffic&days=7");
  expect(traffic.data).toEqual({
    days: 7,
    totals: { views: 6, visitors: 1, comments: 0, openComments: 0 },
    daily: combined.daily,
  });
  expect(traffic.field("daily")).toHaveLength(7);
  expect(traffic.field("daily").slice(-2)).toEqual(
    [1, 0].map((n) => ({ day: day(n), views: 3, visitors: 1 })),
  );
  return combined;
}
it("returns independent traffic and reader sections and keeps the combined report", async () => {
  const { h: harness, owner, mia, page } = await team();
  const site = await page(owner.key, { name: "Reading", accessLevel: "workspace" });
  const path = `/api/sites/${site.id}/stats`;
  const getResource = (query: string, key = owner.key): Promise<TestResponse> =>
    harness.get(path + query, { key });
  const empty = await getResource("?section=readers");
  expect(empty.data).toEqual({ days: 30, readers: [], nextCursor: null });
  const combined = await checkTraffic({ harness, site, getResource });

  const first = await getResource("?section=readers");
  expect(first.data).toEqual({
    days: 30,
    readers: combined.readers.slice(0, 25),
    nextCursor: anyString,
  });
  const more = (cursor: string): string => `?section=readers&cursor=${encodeURIComponent(cursor)}`;
  const second = await getResource(more(first.field("nextCursor")));
  expect(second.field("readers")).toEqual(combined.readers.slice(25));
  const third = await getResource(more(second.field("nextCursor")));
  expect(third.data).toMatchObject({
    nextCursor: null,
    readers: [{ email: "reader50@example.org" }],
  });
  const other = await page(owner.key, { name: "Other report" });
  expect(
    (
      await harness.get(`/api/sites/${other.id}/stats${more(first.field("nextCursor"))}`, {
        key: owner.key,
      })
    ).status,
  ).toBe(400);
  for (const section of ["readers", "traffic"]) {
    expect((await getResource(`?section=${section}`, mia.key)).status).toBe(403);
    expect((await harness.get(`${path}?section=${section}`)).status).toBe(401);
  }
  for (const query of [
    "?section=unknown",
    "?section=traffic&cursor=other",
    "?section=readers&cursor=invalid",
    "?section=readers&limit=26",
    "?limit=5",
  ]) {
    expect((await getResource(query)).status, query).toBe(400);
  }
});

it("counts views and shows page stats and workspace analytics", async () => {
  const { h: harness, ws, owner, mia, page } = await team();
  const createdPage = await page(owner.key, { name: "Counted", accessLevel: "workspace" });
  await harness.get(`/api/view/${createdPage.subdomain}`, { key: mia.key });
  await harness.get(`/api/view/${createdPage.subdomain}`, { key: mia.key });
  const stats = await harness.get(`/api/sites/${createdPage.id}/stats`, { key: owner.key });
  expect(stats.status).toBe(200);
  expect(JSON.stringify(stats.data)).toContain("mia@acme.com");
  expect(
    (await harness.get(`/api/sites/${createdPage.id}/stats`, { key: mia.key })).status,
  ).toBeGreaterThanOrEqual(403);
  const analytics = await harness.get(`/api/workspaces/${ws.id}/analytics?days=30`, {
    key: owner.key,
  });
  expect(analytics.status).toBe(200);
});
