/** Display the date and minute of an ISO timestamp, or a dash for a missing date. */
export function when(iso: string | null | undefined): string {
  if (!iso) return "-";
  return iso.slice(0, 16).replace("T", " ");
}
