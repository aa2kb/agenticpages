import type { User } from "../../db/schema";

/** Call with the owner loaded with the credential on this request. */
export function hasAccountAccess(user: Pick<User, "deletedAt" | "banned">): boolean {
  return !user.deletedAt && !user.banned;
}

export { whileActive } from "./while-active";
export { revokeCredentials } from "./revoke-credentials";
export { markDeleted } from "./mark-deleted";
