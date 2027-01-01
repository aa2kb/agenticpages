import type { Bindings } from "../types";

/** Pages that are not public may only be framed by the app's page viewer. */

export const frameAncestors = (env: Bindings): string =>
  `frame-ancestors 'self' ${new URL(env.APP_URL).origin}`;
