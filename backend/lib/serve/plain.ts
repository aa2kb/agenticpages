import type { Bindings } from "../types";
import type { ErrorKind } from "./templates";
import { errorPage, errorStatus } from "./templates";

/** Headers on every response for user content. Never a Set-Cookie (only the gate endpoints set our own cookie). */
export const BASE_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
} as const;

/** Render a standard hosting error without storing it in a shared cache. */

export function plain(
  env: Bindings,
  kind: ErrorKind,
  extra: Record<string, string> = {},
): Response {
  return new Response(errorPage(kind, env.PUBLIC_URL), {
    status: errorStatus(kind),
    headers: {
      ...BASE_HEADERS,
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      ...extra,
    },
  });
}
