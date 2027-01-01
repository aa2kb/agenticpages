import type { Io } from "../types";
import { credentialsPath } from "./path";
import { readProfiles } from "./read-profiles";
import { writeProfiles } from "./write-profiles";
/** Write a profile for this origin and keep the others. */
export async function saveKey(
  io: Pick<Io, "env" | "home">,
  apiUrl: string,
  { apiKey, email }: { apiKey: string; email?: string | undefined },
): Promise<string> {
  const creds = await readProfiles(io);
  creds.profiles[apiUrl] = {
    apiKey,
    ...(email ? { email } : {}),
    savedAt: new Date().toISOString(),
  };
  await writeProfiles(io, creds);
  return credentialsPath(io);
}
