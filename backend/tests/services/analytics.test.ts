import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { analyticsWeekly, sites } from "../../db/schema";
import { rollupWeeks, syncAnalytics, weekStartOf } from "../../lib/services/analytics";
import { makeHarness } from "../support/helpers";
import { seedSite } from "../support/test-seed";

const aeResponse = (data: unknown[]) => new Response(JSON.stringify({ data }), { status: 200 });
const configured = { CF_ACCOUNT_ID: "acct1", CF_ANALYTICS_TOKEN: "an-secret" } as const;
// Wednesday 2026-12-16 12:00 UTC: this week starts Monday 2026-12-14.
const NOW = Date.parse("2026-12-16T12:00:00Z");

describe("weeks", () => {
  it("starts on Monday, UTC", () => {
    expect(weekStartOf(Date.parse("2026-12-14T00:00:00Z"))).toBe("2026-12-14");
    expect(weekStartOf(Date.parse("2026-12-20T23:59:59Z"))).toBe("2026-12-14");
    expect(weekStartOf(Date.parse("2026-12-21T00:00:00Z"))).toBe("2026-12-21");
    expect(weekStartOf(Date.parse("2027-01-01T10:00:00Z"))).toBe("2026-12-28");
  });

  it("rolls visitor-days up into weeks", () => {
    const rows = [
      { siteId: "s", day: "2026-12-14", visitor: "a", views: 3, seconds: 60 },
      { siteId: "s", day: "2026-12-15", visitor: "a", views: 1, seconds: 0 },
      { siteId: "s", day: "2026-12-15", visitor: "b", views: 1, seconds: 0 },
      { siteId: "s", day: "2026-12-08", visitor: "c", views: 2, seconds: 30 },
      { siteId: "t", day: "2026-12-14", visitor: "a", views: 5, seconds: 10 },
    ];
    const out = rollupWeeks(rows).sort((x, y) =>
      (x.siteId + x.weekStart).localeCompare(y.siteId + y.weekStart),
    );
    expect(out).toEqual([
      {
        siteId: "s",
        weekStart: "2026-12-07",
        visitors: 1,
        pageviews: 2,
        sessions: 1,
        avgSessionDuration: "30.00",
        bounceRate: "0.0000",
      },
      {
        siteId: "s",
        weekStart: "2026-12-14",
        visitors: 2,
        pageviews: 5,
        sessions: 3,
        avgSessionDuration: "20.00",
        bounceRate: "0.6667",
      },
      {
        siteId: "t",
        weekStart: "2026-12-14",
        visitors: 1,
        pageviews: 5,
        sessions: 1,
        avgSessionDuration: "10.00",
        bounceRate: "0.0000",
      },
    ]);
  });
});

describe("syncAnalytics", () => {
  it("needs the Cloudflare settings", async () => {
    const h = makeHarness();
    await expect(syncAnalytics(h.env, h.db, { fetch: vi.fn() as never })).rejects.toMatchObject({
      status: 503,
      code: "not_configured",
    });
  });

  it("reads Analytics Engine, stores weeks and totals, ignores unknown sites, and can run twice", async () => {
    const h = makeHarness(configured);
    const owner = await h.user();
    const site = await seedSite(h, owner.user.id);
    const data = [
      { site_id: site.id, day: "2026-12-14", visitor: "a", views: "3", seconds: "60" },
      { site_id: site.id, day: "2026-12-15", visitor: "a", views: "1", seconds: "0" },
      { site_id: site.id, day: "2026-12-15", visitor: "b", views: "1", seconds: "0" },
      { site_id: "st_gone", day: "2026-12-15", visitor: "z", views: "9", seconds: "1" },
    ];
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      aeResponse(data),
    );
    const first = await syncAnalytics(h.env, h.db, { fetch: fetchMock, now: NOW });
    expect(first).toEqual({ processed: 4, updated: 1, weeks: 1 });

    const [call] = fetchMock.mock.calls;
    expect(String(call![0])).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acct1/analytics_engine/sql",
    );
    expect((call![1]!.headers as Record<string, string>).authorization).toBe("Bearer an-secret");
    expect(String(call![1]!.body)).toMatch(
      /FROM agenticpages_hits WHERE timestamp >= toDateTime\(\d+\)/,
    );

    const [week] = await h.db
      .select()
      .from(analyticsWeekly)
      .where(eq(analyticsWeekly.siteId, site.id));
    expect(week).toMatchObject({
      weekStart: "2026-12-14",
      visitors: 2,
      pageviews: 5,
      sessions: 3,
      avgSessionDuration: "20.00",
      bounceRate: "0.6667",
    });
    const [row] = await h.db.select().from(sites).where(eq(sites.id, site.id));
    expect(row).toMatchObject({
      analyticsVisitors: 2,
      analyticsPageviews: 5,
      analyticsSessions: 3,
      analyticsAvgSessionDuration: "20.00",
      analyticsBounceRate: "0.6667",
    });
    expect(row!.analyticsSyncedAt!.getTime()).toBe(NOW);

    await syncAnalytics(h.env, h.db, { fetch: fetchMock, now: NOW });
    expect(await h.db.select().from(analyticsWeekly)).toHaveLength(1);
  });

  it("stops on an error answer without touching the data", async () => {
    const h = makeHarness(configured);
    await expect(
      syncAnalytics(h.env, h.db, {
        fetch: async () => new Response("no", { status: 500 }),
      }),
    ).rejects.toMatchObject({ status: 502 });
  });
});

describe("weekly analytics route", () => {
  it("returns weeks oldest first, limited to the asked range, plus totals", async () => {
    const h = makeHarness(configured);
    const owner = await h.user();
    const other = await h.user();
    const site = await seedSite(h, owner.user.id);
    expect(
      (await h.call("GET", `/api/sites/${site.id}/analytics/weekly`, { key: other.key })).status,
    ).toBe(404);
    expect((await h.call("GET", `/api/sites/${site.id}/analytics/weekly`)).status).toBe(401);

    const empty = await h.call("GET", `/api/sites/${site.id}/analytics/weekly`, { key: owner.key });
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

    const today = weekStartOf(Date.now());
    const old = weekStartOf(Date.now() - 20 * 7 * 86_400_000);
    await h.db.insert(analyticsWeekly).values([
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
    const r = await h.call("GET", `/api/sites/${site.id}/analytics/weekly?weeks=4`, {
      key: owner.key,
    });
    expect(r.data.weeks).toEqual([
      {
        weekStart: today,
        visitors: 4,
        pageviews: 9,
        sessions: 5,
        avgSessionDuration: 12.5,
        bounceRate: 0.4,
        syncedAt: expect.any(String),
      },
    ]);
    const wide = await h.call("GET", `/api/sites/${site.id}/analytics/weekly?weeks=52`, {
      key: owner.key,
    });
    expect(wide.data.weeks.map((w: { weekStart: string }) => w.weekStart)).toEqual([old, today]);
    expect(
      (await h.call("GET", `/api/sites/${site.id}/analytics/weekly?weeks=0`, { key: owner.key }))
        .status,
    ).toBe(400);
    expect(
      (await h.call("GET", `/api/sites/${site.id}/analytics/weekly?weeks=53`, { key: owner.key }))
        .status,
    ).toBe(400);
  });
});
