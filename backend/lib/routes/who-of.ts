import type { Identity } from "./identify";

/** Select the identity fields used to check page permissions. */
export const whoOf = (
  id: Identity,
): {
  inviteRole: "view" | "comment" | undefined;
  userId: string | null;
  email: string | null;
  platformAdmin: boolean;
} => ({
  inviteRole: id.kind === "reader" ? id.inviteRole : undefined,
  userId: id.userId,
  email: id.email,
  platformAdmin: id.platformAdmin,
});
