import { HttpError } from "./errors";

export { safeMethod } from "./safe-method";
export { paused } from "./paused";
export const retry = { "Retry-After": "60", "Cache-Control": "no-store" };
export const message =
  "AgenticPages is temporarily read-only for maintenance. Your change was not saved. Try again in a minute.";
/** Tell callers when to retry a write blocked by maintenance. */
export const maintenance = (): HttpError =>
  new HttpError(503, "read_only", { message, headers: retry });
