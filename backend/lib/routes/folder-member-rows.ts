import { and, eq, isNull } from "drizzle-orm";

import { folderMembers, users } from "../../db/schema";
import type { Db } from "../helpers/db";
import { displayName } from "../services/workspaces";
import { emailFor } from "./email-for";
import type { Reader } from "./email-for";

/** List active folder members with their display profiles, as the reader may see them. */
export async function folderMemberRows(
  db: Db,
  folderId: string,
  reader: Reader,
): Promise<
  {
    id: string;
    userId: string;
    email: string;
    name: string | null;
    imageUrl: string | null;
    role: "viewer" | "editor";
    createdAt: string;
  }[]
> {
  const rows = await db
    .select({ m: folderMembers, u: users })
    .from(folderMembers)
    .innerJoin(users, and(eq(users.id, folderMembers.userId), isNull(users.deletedAt)))
    .where(eq(folderMembers.folderId, folderId));
  return rows.map(({ m: membership, u: account }) => ({
    id: membership.id,
    userId: account.id,
    email: emailFor(reader, account.email),
    name: displayName(account),
    imageUrl: account.profileImageUrl,
    role: membership.role,
    createdAt: membership.createdAt.toISOString(),
  }));
}
