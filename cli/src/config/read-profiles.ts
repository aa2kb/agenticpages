import { isRecord } from "../../../backend/lib/helpers/is-record";
import { parseJson } from "../../../backend/lib/helpers/parse-json";
import { readTextFile } from "../read-text-file";
import type { Io } from "../types";
import { credentialsPath } from "./path";

export type Credentials = { version: 1; profiles: Record<string, unknown> };
/** Load all profiles while preserving unrecognized fields. */
export async function readProfiles(io: Pick<Io, "env" | "home">): Promise<Credentials> {
  const text = await readTextFile(credentialsPath(io));
  const parsed = text === null ? null : parseJson(text);
  if (isRecord(parsed) && parsed.version === 1 && isRecord(parsed.profiles)) {
    // Keep other profiles intact even when this CLI cannot read their fields.
    return { ...parsed, version: 1, profiles: parsed.profiles };
  }
  // No file yet, or unreadable: start fresh.
  return { version: 1, profiles: {} };
}
