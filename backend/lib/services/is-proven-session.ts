import { PROVEN } from "./page-session-digest";

/**
 * Tell whether a code proved the person behind a stored page session. Sessions without the mark were opened by the link
 * alone, before codes were needed. Anybody may have them, so they no longer count.
 */
export const isProvenSession = (digest: string): boolean => digest.startsWith(PROVEN);
