import { expect, it } from "vitest";

import type { Site } from "../../../db/schema";
import { analyticsWeekly } from "../../../db/schema";
import { weekStartOf } from "../../../lib/services/analytics";
import type { TestUser, Harness } from "../../support/harness";
import { makeHarness } from "../../support/harness";
import { seedSite } from "../../support/test-seed";

const anyString: unknown = expect.any(String);

const configured = { CF_ACCOUNT_ID: "acct1", CF_ANALYTICS_TOKEN: "an-secret" } as const;
// Wednesday 2026-12-16 12:00 UTC: this week starts Monday 2026-12-14.

async function checkEmptyWeeks(harness: Harness, site: Site, owner: TestUser): Promise<void> {
  const empty = await harness.get(`/api/sites/${site.id}/analytics/weekly`, { key: owner.key });
  expect(empty.data).toEqual({
    enabled: true,
    weeks: [],
    summary: {
      visitors: null,
      pageviews: null,
      sessions: null,
      avgSessionDuration: null,
      bounceRate: null,
      syncedAt: null,
    },
  });
}
it("returns weeks oldest first, limited to the asked range, plus totals", async () => {
  const harness = makeHarness(configured);
  const owner = await harness.user();
  const other = await harness.user();
  const site = await seedSite(harness, owner.user.id);
  const url = `/api/sites/${site.id}/analytics/weekly`;
  expect((await harness.get(url, { key: other.key })).status).toBe(404);
  expect((await harness.get(`/api/sites/${site.id}/analytics/weekly`)).status).toBe(401);

  await checkEmptyWeeks(harness, site, owner);
  const today = weekStartOf(Date.now());
  const old = weekStartOf(Date.now() - 20 * 7 * 86_400_000);
  await harness.db.insert(analyticsWeekly).values([
    {
      siteId: site.id,
      weekStart: today,
      visitors: 4,
      pageviews: 9,
      sessions: 5,
      avgSessionDuration: "12.50",
      bounceRate: "0.4000",
    },
    { siteId: site.id, weekStart: old, visitors: 1, pageviews: 1, sessions: 1 },
  ]);
  const response = await harness.get(`${url}?weeks=4`, {
    key: owner.key,
  });
  expect(response.field("weeks")).toEqual([
    {
      weekStart: today,
      visitors: 4,
      pageviews: 9,
      sessions: 5,
      avgSessionDuration: 12.5,
      bounceRate: 0.4,
      syncedAt: anyString,
    },
  ]);
  const wide = await harness.get(`${url}?weeks=52`, {
    key: owner.key,
  });
  expect(wide.field("weeks").map((w) => w.weekStart)).toEqual([old, today]);
  expect((await harness.get(`${url}?weeks=0`, { key: owner.key })).status).toBe(400);
  expect((await harness.get(`${url}?weeks=53`, { key: owner.key })).status).toBe(400);
});
