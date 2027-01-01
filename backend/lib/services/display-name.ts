/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */

import type { User } from "../../db/schema";

/** Build a member name from the available profile fields. */
export const displayName = (
  account: Pick<User, "firstName" | "lastName"> | null | undefined,
): string | null =>
  account ? [account.firstName, account.lastName].filter(Boolean).join(" ") || null : null;
