/** Monday (UTC) of the week `time` is in, as YYYY-MM-DD. */
export function weekStartOf(time: number | Date): string {
  const date = new Date(typeof time === "number" ? time : time.getTime());
  const day = (date.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day))
    .toISOString()
    .slice(0, 10);
}
