import { checkApiClock } from "./doctor/api";
import { diagnoseKey } from "./doctor/key";
import { checkNode } from "./doctor/node";
import { checkCredentialFile } from "./doctor/permissions";
import { table } from "./output";
import { CliError } from "./types";
import type { Ctx } from "./types";

export type CheckStatus = "ok" | "warn" | "fail";
export type Check = { name: string; status: CheckStatus; detail: string; fix?: string | undefined };

export { checkNode, MIN_NODE_MAJOR } from "./doctor/node";
export { checkClock, SKEW_WARN_MS, SKEW_FAIL_MS } from "./doctor/clock";
/** Check runtime, API, clock and credential health, then print the combined report. */
export async function doctor(ctx: Ctx): Promise<void> {
  const { io, api, out } = ctx;
  const checks: Check[] = [checkNode(io.nodeVersion)];
  const reachable = await checkApiClock(ctx, checks);
  await diagnoseKey(ctx, { reachable }, checks);
  await checkCredentialFile(ctx, checks);
  const failed = checks.filter((c) => c.status === "fail");
  const ok = failed.length === 0;
  const mark = (status: CheckStatus): string => {
    if (status === "ok") return out.style.green("ok");
    return status === "warn" ? out.style.yellow("warn") : out.style.red("fail");
  };
  out.data(
    { ok, apiUrl: api.apiUrl, cliNode: io.nodeVersion, checks },
    () =>
      [
        table(
          ["CHECK", "STATUS", "DETAIL"],
          checks.map((c) => [c.name, mark(c.status), c.detail]),
          out.style,
        ),
        ...checks.filter((c) => c.fix).map((c) => `${out.style.dim(`${c.name}:`)} ${c.fix}`),
        ok
          ? out.style.green("All good.")
          : out.style.red(`${failed.length} check${failed.length === 1 ? "" : "s"} failed.`),
      ].join("\n"),
    () => (ok ? "ok" : failed.map((c) => c.name).join("\n")),
  );
  // The result is already printed; only the exit code is left to set.
  if (!ok) {
    throw new CliError(`${failed.length} check${failed.length === 1 ? "" : "s"} failed`, {
      code: "doctor_failed",
      reported: true,
    });
  }
}
