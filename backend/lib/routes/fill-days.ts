import { since } from "./insight-date";

/** Fill missing days in a traffic series with zero counts. */

export function fillDays(
  days: number,
  rows: { day: string; views: number; visitors: number }[],
): { day: string; views: number; visitors: number }[] {
  const by = new Map(rows.map((r) => [r.day, r]));
  return Array.from({ length: days }, (_, i) => {
    const dayKey = since(days - i);
    const row = by.get(dayKey);
    return { day: dayKey, views: row?.views ?? 0, visitors: row?.visitors ?? 0 };
  });
}
