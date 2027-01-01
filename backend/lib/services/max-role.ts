import type { PageRole } from "./page-roles";
import { ROLE_RANK } from "./page-roles";

/** Select the stronger of two permission grants. */

export const maxRole = (first: PageRole, second: PageRole): PageRole =>
  ROLE_RANK[first] >= ROLE_RANK[second] ? first : second;
