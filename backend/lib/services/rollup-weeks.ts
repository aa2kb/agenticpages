import type { WeekRollup } from "./analytics";
import type { VisitorDay } from "./read-visitor-days";
import { weekStartOf } from "./week-start-of";
/** Groups per-visitor-per-day rows into weekly numbers. A "session" is one visitor on one day; a bounce is a one-page session. */
export function rollupWeeks(rows: VisitorDay[]): WeekRollup[] {
  const groups = new Map<string, VisitorDay[]>();
  for (const row of rows) {
    const key = `${row.siteId}|${weekStartOf(Date.parse(`${row.day}T00:00:00Z`))}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups].map(([key, list]) => {
    const [siteId = "", weekStart = ""] = key.split("|");
    const sessions = list.length;
    const bounces = list.filter((r) => r.views <= 1).length;
    const seconds = list.reduce((sum, r) => sum + r.seconds, 0);
    return {
      siteId,
      weekStart,
      visitors: new Set(list.map((r) => r.visitor)).size,
      pageviews: list.reduce((sum, r) => sum + r.views, 0),
      sessions,
      avgSessionDuration: (seconds / sessions).toFixed(2),
      bounceRate: (bounces / sessions).toFixed(4),
    };
  });
}
