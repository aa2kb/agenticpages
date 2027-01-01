import type { Check } from "../doctor";
import { errorMessage } from "../error-message";
import { readJson } from "../read-json";
import { readStatus } from "../read-status";
import type { Ctx } from "../types";
import { checkClock } from "./clock";
/** Append health and clock results from one API round trip. */
export async function checkApiClock({ api, io }: Ctx, checks: Check[]): Promise<boolean> {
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
    const payload = await readJson(res);
    const status = readStatus(payload);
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
  return reachable;
}
