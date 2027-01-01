/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */

import type { User, WorkspaceMember } from "../../db/schema";
import { displayName } from "./display-name";

/** Combine a membership with its optional account details. */
export function memberView(
  memberRow: WorkspaceMember,
  account?: User | null,
): {
  id: string;
  email: string;
  userId: string | null;
  name: string | null;
  imageUrl: string | null;
  role: "owner" | "admin" | "member";
  status: "active" | "invited";
  invitedBy: string | null;
  joinedAt: string | null;
  createdAt: string;
} {
  return {
    id: memberRow.id,
    email: memberRow.email,
    userId: memberRow.userId,
    name: displayName(account),
    imageUrl: account?.profileImageUrl ?? null,
    role: memberRow.role,
    status: memberRow.status,
    invitedBy: memberRow.invitedBy,
    joinedAt: memberRow.joinedAt?.toISOString() ?? null,
    createdAt: memberRow.createdAt.toISOString(),
  };
}
