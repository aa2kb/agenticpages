import { and, eq } from "drizzle-orm";

import { workspaceMembers } from "../../db/schema";
import type { Site, Workspace } from "../../db/schema";
import type { Db } from "../helpers/db";
import type { PageRole } from "../services/permissions";
import { visibleMember } from "../services/workspaces";
import type { Identity } from "./identify";

export type Viewer = {
  who: Identity;
  role: PageRole;
  teamIds: Set<string>;
  teamEmails: Set<string>;
};

/** Collect the page owner and active team members for comment visibility. */

export async function team(
  db: Db,
  ws: Workspace | null,
  site: Pick<Site, "ownerId">,
): Promise<{ teamIds: Set<string>; teamEmails: Set<string> }> {
  const teamIds = new Set<string>([site.ownerId]);
  const teamEmails = new Set<string>();
  if (ws) {
    const rows = await db
      .select({ userId: workspaceMembers.userId, email: workspaceMembers.email })
      .from(workspaceMembers)
      .where(
        and(
          visibleMember,
          eq(workspaceMembers.workspaceId, ws.id),
          eq(workspaceMembers.status, "active"),
        ),
      );
    for (const member of rows) {
      if (member.userId) teamIds.add(member.userId);
      teamEmails.add(member.email.toLowerCase());
    }
  }
  return { teamIds, teamEmails };
}
