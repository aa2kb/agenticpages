import { and, inArray, isNull, sql } from "drizzle-orm";

import { comments, pageVisits, siteShares, sites } from "../../db/schema";
import type { Site } from "../../db/schema";
import type { VisitorSchema } from "../contracts/visitors";
import type { Db } from "../helpers/db";
import type { z } from "../helpers/openapi";
import { requireRow } from "../helpers/require-row";
import type { AppEnv } from "../types";
import { pageRef } from "./page-ref";
import { reportScope } from "./report-scope";
import { teamEmails } from "./team-emails";
import { visitorNames } from "./visitor-names";
import type { VisitorTotal } from "./visitor-totals";
import { visitorTotals } from "./visitor-totals";

type Visitor = z.infer<typeof VisitorSchema>;
type Actor = { id: string; email: string };
function visitorSource(visitor: VisitorTotal, inviters: Map<string, string>): Visitor["source"] {
  if (!visitor.invited) return { type: visitor.commented ? "comment" : "verified", by: null };
  const sender = visitor.invitedBy;
  if (!sender) return { type: "invited", by: null };
  const by = inviters.get(sender) ?? (sender.includes("@") ? sender : null);
  return { type: "invited", by };
}
async function loadVisitorRecords(
  db: Db,
  workspaceId: string,
  actor: Actor,
): Promise<Parameters<typeof visitorTotals>[0]> {
  const scope = db.select({ id: sites.id }).from(sites).where(reportScope(workspaceId, actor.id));
  const [shares, visits, cms] = await Promise.all([
    db.select().from(siteShares).where(inArray(siteShares.siteId, scope)),
    db.select().from(pageVisits).where(inArray(pageVisits.siteId, scope)),
    db
      .select({
        email: sql<string>`lower(${comments.authorEmail})`,
        siteId: comments.siteId,
        createdAt: comments.createdAt,
      })
      .from(comments)
      .where(and(inArray(comments.siteId, scope), isNull(comments.deletedAt))),
  ]);

  return { shares, visits, cms };
}
/** Everyone outside the team with an invitation, a view or a comment on the workspace's pages. */
export async function visitorRows(
  db: Db,
  env: AppEnv["Bindings"],

  {
    workspaceId,
    actor,
    workspaceLabel,
  }: { workspaceId: string; actor: Actor; workspaceLabel: string | null },
): Promise<{ rows: Visitor[]; byId: Map<string, Site>; pagesViewed: number }> {
  const [pages, members] = await Promise.all([
    db.select().from(sites).where(reportScope(workspaceId, actor.id)),
    teamEmails(db, workspaceId),
  ]);
  const byId = new Map(pages.map((p) => [p.id, p]));
  const team = new Set(members.map((r) => r.member.email.toLowerCase()));
  const records = await loadVisitorRecords(db, workspaceId, actor);
  const acc = visitorTotals(records, { team, byId, actor });
  const { names, inviters } = await visitorNames(db, acc);
  const rows = [...acc.values()].map((visitor) => {
    const lastSite = visitor.lastSite ? byId.get(visitor.lastSite) : undefined;
    const status: "active" | "invited" =
      visitor.views > 0 || visitor.commented ? "active" : "invited";
    return {
      email: visitor.email,
      name: names.get(visitor.email) ?? null,
      status,

      source: visitorSource(visitor, inviters),
      lastPage: lastSite ? pageRef(env, lastSite, workspaceLabel) : null,
      sites: Array.from(visitor.sites, ([id, invitedByMe]) => ({
        id,
        name: requireRow(byId.get(id)).name,
        invitedByMe,
      })),
      pages: visitor.pages.size,
      views: visitor.views,
      comments: visitor.comments,
      lastSeenAt: visitor.last?.toISOString() ?? null,
      firstSeenAt: visitor.first?.toISOString() ?? null,
    };
  });
  return { rows, byId, pagesViewed: new Set([...acc.values()].flatMap((a) => [...a.pages])).size };
}
