import { credentialsPath } from "../config";
import type { Check } from "../doctor";
import { readFileInfo } from "../read-file-info";
import type { Ctx } from "../types";
/** Warn when the saved credentials are visible to other users. */
export async function checkCredentialFile({ io, config }: Ctx, checks: Check[]): Promise<void> {
  const sharedBits = 0o077; // Saved key file: readable by you only.
  if (config.keySource === "file" && process.platform !== "win32") {
    const info = await readFileInfo(credentialsPath(io));
    if (info && (info.mode & sharedBits) !== 0) {
      checks.push({
        name: "credentials",
        status: "warn",
        detail: `${credentialsPath(io)} can be read by other users`,
        fix: `Run: chmod 600 "${credentialsPath(io)}"`,
      });
    } else if (info) {
      checks.push({
        name: "credentials",
        status: "ok",
        detail: `${credentialsPath(io)} is private`,
      });
    }
  }
}
