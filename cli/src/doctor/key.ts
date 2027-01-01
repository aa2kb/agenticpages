import { credentialsPath } from "../config";
import type { Check } from "../doctor";
import { errorMessage } from "../error-message";
import { doctorReplies } from "../replies/doctor";
import { CliError } from "../types";
import type { Ctx } from "../types";

function keySource({ config, io }: Ctx): string | null {
  if (config.keySource === "flag") return "--key";
  if (config.keySource === "env") return "AGENTICPAGES_API_KEY";
  return config.keySource === "file" ? credentialsPath(io) : null;
}
/** Report where the key came from and whether the API accepts it. */
export async function diagnoseKey(
  ctx: Ctx,
  { reachable }: { reachable: boolean },
  checks: Check[],
): Promise<void> {
  const { api, config } = ctx;
  const source = keySource(ctx);
  if (!config.key) {
    checks.push({
      name: "key",
      status: "warn",
      detail: "Not signed in",
      fix: "Run `agenticpages login`, or set AGENTICPAGES_API_KEY.",
    });
  } else if (reachable) {
    try {
      const me = await api.request("GET", "/api/me", { check: doctorReplies.user });
      checks.push({
        name: "key",
        status: "ok",
        detail: `Signed in as ${me.user.email}${me.user.isAdmin ? " (admin)" : ""}, key from ${source}`,
      });
    } catch (error) {
      const err = error instanceof CliError ? error : new CliError(errorMessage(error));
      checks.push({
        name: "key",
        status: "fail",
        detail:
          err.status === 401
            ? `The key from ${source} was rejected (revoked or wrong)`
            : `Checking the key failed: ${err.message}`,
        fix:
          err.status === 401
            ? "Run `agenticpages login` again, or set a valid AGENTICPAGES_API_KEY."
            : undefined,
      });
    }
  } else {
    checks.push({
      name: "key",
      status: "warn",
      detail: `Key from ${source}, not checked: the API could not be reached`,
    });
  }
}
