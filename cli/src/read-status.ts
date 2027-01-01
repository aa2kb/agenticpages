import { isRecord } from "../../backend/lib/helpers/is-record";

/** Return a health status only for a JSON object with a string status. */
export function readStatus(value: unknown): string | undefined {
  return isRecord(value) && typeof value.status === "string" ? value.status : undefined;
}
