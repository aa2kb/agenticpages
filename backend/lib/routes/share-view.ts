import type { siteShares } from "../../db/schema";

/** Select the public share fields and serialize the creation timestamp. */

export const toShare = (
  row: typeof siteShares.$inferSelect,
): {
  id: string;
  siteId: string;
  email: string;
  role: "view" | "comment";
  invitedBy: string | null;
  createdAt: string;
} => ({
  id: row.id,
  siteId: row.siteId,
  email: row.email,
  role: row.role,
  invitedBy: row.invitedBy,
  createdAt: row.createdAt.toISOString(),
});
