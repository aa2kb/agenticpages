import { rm } from "node:fs/promises";

import type { Io } from "../types";
import { credentialsPath } from "./path";
import { readProfiles } from "./read-profiles";
import { writeProfiles } from "./write-profiles";

/** Forgets the saved key for one API address. Returns false when there was none. */
export async function forgetKey(io: Pick<Io, "env" | "home">, apiUrl: string): Promise<boolean> {
  const creds = await readProfiles(io);
  if (creds.profiles[apiUrl] === undefined) return false;
  creds.profiles = Object.fromEntries(
    Object.entries(creds.profiles).filter(([origin]) => origin !== apiUrl),
  );
  if (Object.keys(creds.profiles).length === 0) await rm(credentialsPath(io), { force: true });
  else await writeProfiles(io, creds);
  return true;
}
