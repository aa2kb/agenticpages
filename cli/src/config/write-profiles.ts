import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { Io } from "../types";
import { credentialsPath } from "./path";
import type { Credentials } from "./read-profiles";
/** Replace the credentials file atomically, with owner-only access. */
export async function writeProfiles(
  io: Pick<Io, "env" | "home">,
  creds: Credentials,
): Promise<void> {
  const privateMode = 0o600;
  const file = credentialsPath(io);
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporaryFile = `${file}.${process.pid}.tmp`;
  await writeFile(temporaryFile, `${JSON.stringify(creds, null, 2)}\n`, { mode: privateMode });
  await chmod(temporaryFile, privateMode);
  await rename(temporaryFile, file);
}
