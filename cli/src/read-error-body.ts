import { isRecord } from "../../backend/lib/helpers/is-record";
import { readJson } from "./read-json";

/** Keep a non-JSON reply distinct from JSON without a server error object. */
export async function readErrorBody(response: Response): Promise<Record<string, unknown> | null> {
  const data = await readJson(response);
  if (data === null) return null;
  return isRecord(data) && isRecord(data.error) ? data.error : {};
}
