import type { User } from "../../db/schema";

/** Public shape of a user. */
export const userView = (
  account: User,
): {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
  isAdmin: boolean;
  currentWorkspaceId: string | null;
  createdAt: string;
} => ({
  id: account.id,
  email: account.email,
  firstName: account.firstName,
  lastName: account.lastName,
  profileImageUrl: account.profileImageUrl,
  isAdmin: account.isAdmin,
  currentWorkspaceId: account.currentWorkspaceId,
  createdAt: account.createdAt.toISOString(),
});
