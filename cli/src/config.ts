import { isRecord } from "../../backend/lib/helpers/is-record";
import { normalizeApiUrl } from "./config/normalize";
import { readProfiles } from "./config/read-profiles";
import type { Config, Io } from "./types";

export const DEFAULT_API_URL = "https://agenticpages.dev";

export { normalizeApiUrl } from "./config/normalize";
export { credentialsPath } from "./config/path";
export { forgetKey } from "./config/forget";
export { saveKey } from "./config/save";
/** Flag first, then environment, then the saved file. The saved key only ever goes to the address it was saved for. */
export async function resolveConfig(
  io: Pick<Io, "env" | "home">,
  flags: { "api-url"?: string | undefined; key?: string | undefined },
): Promise<Config> {
  const apiUrl = normalizeApiUrl(
    flags["api-url"] ?? io.env.AGENTICPAGES_API_URL ?? DEFAULT_API_URL,
  );
  if (flags.key) return { apiUrl, key: flags.key, keySource: "flag" };
  if (io.env.AGENTICPAGES_API_KEY) {
    return { apiUrl, key: io.env.AGENTICPAGES_API_KEY, keySource: "env" };
  }
  const credentials = await readProfiles(io);
  const saved = credentials.profiles[apiUrl];
  return isRecord(saved) && typeof saved.apiKey === "string"
    ? { apiUrl, key: saved.apiKey, keySource: "file" }
    : { apiUrl, key: null, keySource: null };
}
