import type { Bindings } from "../types";
import { HttpError } from "./errors";

// Operator binding only. Never derive this from a request, a cookie or cached application data.
export const paused = (env: Pick<Bindings, "AP_READ_ONLY">): boolean =>
  Boolean(env.AP_READ_ONLY) && env.AP_READ_ONLY !== "0";
export const safeMethod = (method: string): boolean => ["GET", "HEAD", "OPTIONS"].includes(method);
export const retry = { "Retry-After": "60", "Cache-Control": "no-store" };
export const message =
  "AgenticPages is temporarily read-only for maintenance. Your change was not saved. Try again in a minute.";
export const maintenance = (): HttpError => new HttpError(503, "read_only", message, retry);
