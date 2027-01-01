import type { pageViewDays } from "../../db/schema";

type Counts = Map<string, { views: number; visitors: Set<string> }>;
type Mix = { team: Set<string>; guests: Set<string>; anonymous: Set<string> };
/** Count daily and page traffic with separate known and anonymous reader totals. */

export function aggregateViews(
  viewRows: (typeof pageViewDays.$inferSelect)[],
  teamSet: Set<string>,
): { dayAgg: Counts; pageAgg: Counts; mix: Mix; allVisitors: Set<string> } {
  const dayAgg = new Map<string, { views: number; visitors: Set<string> }>();
  const pageAgg = new Map<string, { views: number; visitors: Set<string> }>();
  const mix = {
    team: new Set<string>(),
    guests: new Set<string>(),
    anonymous: new Set<string>(),
  };
  const allVisitors = new Set<string>();
  for (const row of viewRows) {
    const dayTotals = dayAgg.get(row.day) ?? { views: 0, visitors: new Set() };
    dayTotals.views += row.views;
    dayTotals.visitors.add(row.visitor);
    dayAgg.set(row.day, dayTotals);
    const pageStats = pageAgg.get(row.siteId) ?? { views: 0, visitors: new Set() };
    pageStats.views += row.views;
    pageStats.visitors.add(row.visitor);
    pageAgg.set(row.siteId, pageStats);
    allVisitors.add(row.visitor);

    if (!row.known) mix.anonymous.add(row.visitor);
    else if (teamSet.has(row.visitor)) mix.team.add(row.visitor);
    else mix.guests.add(row.visitor);
  }
  return { dayAgg, pageAgg, mix, allVisitors };
}
