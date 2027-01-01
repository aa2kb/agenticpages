import type { Bindings } from "../types";

/** Read the configured administrator addresses. */
export const adminEmails = (env: Pick<Bindings, "ADMIN_EMAILS">): string[] =>
  (env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
