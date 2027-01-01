/** A value as text for an address: lists with commas, nothing for null, and JSON for an object. */
export function toText(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((item: unknown) => toText(item)).join(",");
  return JSON.stringify(value);
}
