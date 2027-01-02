import { and, eq } from "drizzle-orm";

import { workspaceMembers } from "../../db/schema";
import type { Workspace } from "../../db/schema";
import type { Db } from "../helpers/db";
import type { PageRole } from "../services/permissions";
import { visibleMember } from "../services/workspaces";
import type { Identity } from "./identify";

export type Team = { teamIds: ReadonlySet<string>; teamEmails: ReadonlySet<string> };
/** One person on one page, with everything that decides which comments they see. */
export type Viewer = Team & {
  who: Identity;
  role: PageRole;
  /** The page's owner belongs to its team, also from outside the workspace. */
  ownerId: string;
  visibility: "own" | "all";
};

/** The active members of a workspace. */
export async function workspaceTeam(db: Db, ws: Workspace | null): Promise<Team> {
  if (!ws) return { teamIds: new Set(), teamEmails: new Set() };
  const members = await db
    .select({ userId: workspaceMembers.userId, email: workspaceMembers.email })
    .from(workspaceMembers)
    .where(
      and(
        visibleMember,
        eq(workspaceMembers.workspaceId, ws.id),
        eq(workspaceMembers.status, "active"),
      ),
    );
  return {
    teamIds: new Set(members.flatMap((member) => member.userId ?? [])),
    teamEmails: new Set(members.map((member) => member.email.toLowerCase())),
  };
}
