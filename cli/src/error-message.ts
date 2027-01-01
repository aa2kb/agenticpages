import { isRecord } from "../../backend/lib/helpers/is-record";

/** Read a thrown message, including errors from a different runtime. */
export function errorMessage(value: unknown): string {
  return isRecord(value) && typeof value.message === "string" ? value.message : String(value);
}
