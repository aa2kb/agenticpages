import { credentialsPath } from "./config";
/** `agenticpages doctor`: checks the setup a script or agent depends on, and says how to fix what is wrong. */
import { errorMessage } from "./error-message";
import { table } from "./output";
import { readFileInfo } from "./read-file-info";
import { readJson } from "./read-json";
import { readStatus } from "./read-status";
import { doctorReplies } from "./replies/doctor";
import { CliError } from "./types";
import type { Ctx } from "./types";

export type CheckStatus = "ok" | "warn" | "fail";
export type Check = { name: string; status: CheckStatus; detail: string; fix?: string | undefined };

export const MIN_NODE_MAJOR = 20;
/** Clock skew limits. Upload links and sign-in codes expire, so a clock far off breaks them. */
export const SKEW_WARN_MS = 30_000;
export const SKEW_FAIL_MS = 300_000;

export function checkNode(version: string): Check {
  const major = Number(version.replace(/^v/, "").split(".")[0]);
  return major >= MIN_NODE_MAJOR
    ? { name: "node", status: "ok", detail: `Node.js ${version}` }
    : {
        name: "node",
        status: "fail",
        detail: `Node.js ${version} is too old`,
        fix: `Install Node.js ${MIN_NODE_MAJOR} or newer from https://nodejs.org.`,
      };
}

export function checkClock(skewMs: number | null): Check {
  if (skewMs === null) {
    return {
      name: "clock",
      status: "warn",
      detail: "The server sent no time, so the clock was not checked",
    };
  }
  const s = Math.round(Math.abs(skewMs) / 1000);
  const side = skewMs > 0 ? "ahead of" : "behind";
  if (Math.abs(skewMs) <= SKEW_WARN_MS) {
    return {
      name: "clock",
      status: "ok",
      detail: s <= 1 ? "In step with the server" : `${s} s ${side} the server`,
    };
  }
  return {
    name: "clock",
    status: Math.abs(skewMs) > SKEW_FAIL_MS ? "fail" : "warn",
    detail: `${s} s ${side} the server`,
    fix: "Turn on automatic date and time in your system settings. Upload links and sign-in codes expire, so a wrong clock breaks them.",
  };
}

export async function doctor(ctx: Ctx): Promise<void> {
  const { io, api, config, out } = ctx;
  const checks: Check[] = [checkNode(io.nodeVersion)];

  // API: reachable and healthy. The Date header gives the server's clock.
  let skew: number | null = null;
  let reachable = false;
  const started = io.now();
  try {
    const res = await api.external(new URL("/api/health", `${api.apiUrl}/`).toString(), {
      headers: { accept: "application/json" },
    });
    const ms = io.now() - started;
    const date = Date.parse(res.headers.get("date") ?? "");
    if (!Number.isNaN(date)) skew = io.now() - ms / 2 - date;
    const status = readStatus(await readJson(res));
    reachable = true;
    if (res.ok && status === "ok") {
      checks.push({ name: "api", status: "ok", detail: `${api.apiUrl} is up (${ms} ms)` });
    } else if (status) {
      checks.push({
        name: "api",
        status: "fail",
        detail: `${api.apiUrl} reports "${status}"`,
        fix: "Try again later, or check https://agenticpages.dev/api/health.",
      });
    } else {
      checks.push({
        name: "api",
        status: "fail",
        detail: `${api.apiUrl} answered ${res.status} but is not an AgenticPages API`,
        fix: "Check --api-url or AGENTICPAGES_API_URL.",
      });
    }
  } catch (error) {
    checks.push({
      name: "api",
      status: "fail",
      detail: errorMessage(error),
      fix: "Check your connection, and --api-url or AGENTICPAGES_API_URL.",
    });
  }
  checks.push(
    reachable
      ? checkClock(skew)
      : { name: "clock", status: "warn", detail: "Not checked: the API could not be reached" },
  );

  // Key: where it comes from, and whether the API accepts it.
  const source =
    config.keySource === "flag"
      ? "--key"
      : config.keySource === "env"
        ? "AGENTICPAGES_API_KEY"
        : config.keySource === "file"
          ? credentialsPath(io)
          : null;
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

  // Saved key file: readable by you only.
  if (config.keySource === "file" && process.platform !== "win32") {
    const info = await readFileInfo(credentialsPath(io));
    if (info && (info.mode & 0o077) !== 0) {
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

  const failed = checks.filter((c) => c.status === "fail");
  const ok = failed.length === 0;
  const mark = (s: CheckStatus) =>
    s === "ok"
      ? out.style.green("ok")
      : s === "warn"
        ? out.style.yellow("warn")
        : out.style.red("fail");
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
