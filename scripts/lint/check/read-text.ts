/** Reads a text value from JSON, or the fallback when it is something else. */
export function readText(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}
