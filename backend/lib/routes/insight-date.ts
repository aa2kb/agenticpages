const dayOf = (d: Date): string => d.toISOString().slice(0, 10);
const DAY_MS = 86_400_000;
/** Find the first UTC day of a reporting interval. */

export const since = (days: number): string => dayOf(new Date(Date.now() - (days - 1) * DAY_MS));
