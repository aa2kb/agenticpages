import { isRecord } from "../../backend/lib/helpers/is-record";

/** Format a metrics column, preferring the owner's name and then the email address. */
export function metricValue(key: string, value: unknown): string {
  if (value == null) return "-";
  if (key !== "owner") {
    if (Array.isArray(value)) return value.join(",");
    return typeof value === "number" || typeof value === "string" ? String(value) : "-";
  }
  if (!isRecord(value)) return "-";
  if (typeof value.name === "string") return value.name;
  return typeof value.email === "string" ? value.email : "-";
}
