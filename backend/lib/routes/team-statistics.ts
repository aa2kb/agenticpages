import type { comments, Site } from "../../db/schema";
import type { getWorkspaceAnalyticsResponse200 } from "../contracts/workspace-analytics";
import type { z } from "../helpers/openapi";
import { displayName } from "../services/workspaces";
import type { teamEmails } from "./team-emails";

type Analytics = z.infer<typeof getWorkspaceAnalyticsResponse200>;
type Counts = Map<string, { views: number; visitors: Set<string> }>;
type Members = Awaited<ReturnType<typeof teamEmails>>;
type TeamInput = {
  team: Members;
  teamSet: Set<string>;
  pages: Site[];
  fromDate: Date;
  pageAgg: Counts;
  recentCms: (typeof comments.$inferSelect)[];
};
/** Count active members and summarize the pages and comments for each member. */

export function teamStatistics(
  activeSince: { email: string }[],
  { team, teamSet, pages, fromDate, pageAgg, recentCms }: TeamInput,
): { people: Analytics["people"]; activeMembers: Set<string> } {
  // The team: what each member published and how much their pages were read.
  const people = team
    .filter((r) => r.member.status === "active")
    .map((row) => {
      const own = pages.filter((p) => p.ownerId === row.member.userId);
      return {
        email: row.member.email,
        name: displayName(row.user),
        pages: own.length,
        published: own.filter((p) => p.createdAt >= fromDate).length,
        views: own.reduce((n, p) => n + (pageAgg.get(p.id)?.views ?? 0), 0),
        comments: recentCms.filter(
          (m) => m.authorEmail.toLowerCase() === row.member.email.toLowerCase(),
        ).length,
      };
    })
    .toSorted((a, b) => b.views - a.views || b.pages - a.pages);

  const activeMembers = new Set(
    activeSince.map((r) => r.email.toLowerCase()).filter((e) => teamSet.has(e)),
  );
  for (const pageStats of pages) {
    if (pageStats.createdAt >= fromDate) {
      const owner = team.find((r) => r.member.userId === pageStats.ownerId);
      if (owner) activeMembers.add(owner.member.email.toLowerCase());
    }
  }

  return { people, activeMembers };
}
