import { notFound } from "../helpers/errors";
import type { PageRole } from "./permissions";

/** The role on an item that the reader may see. Anything else answers "not found", so its details never leave. */
export function requireVisibleRole(role: PageRole): Exclude<PageRole, "none"> {
  if (role === "none") throw notFound();
  return role;
}
