import { sites } from "../../db/schema";
import type { Site } from "../../db/schema";
import type { VisitorSchema } from "../contracts/visitors";
import type { Db } from "../helpers/db";
import { distinct } from "../helpers/distinct";
import { notFound } from "../helpers/errors";
import type { z } from "../helpers/openapi";
import { requireRow } from "../helpers/require-row";
import type { AppEnv } from "../types";
import { pageRef } from "./page-ref";
import { reportScope } from "./report-scope";
import { teamEmails } from "./team-emails";
import { visitorNames } from "./visitor-names";
import { visitorRecords } from "./visitor-records";
import type { VisitorTotal } from "./visitor-totals";
import { visitorTotals } from "./visitor-totals";

type Visitor = z.infer<typeof VisitorSchema>;
type VisitorScope = {
  workspaceId: string;
  actor: { id: string; email: string };
  workspaceLabel: string | null;
  site?: string | undefined;
};
function visitorSource(visitor: VisitorTotal, names: Map<string, string>): Visitor["source"] {
  if (!visitor.invited) {
    return { type: visitor.commented ? "comment" : "verified", by: null, invitedBy: [] };
  }
  const inviters = visitor.inviters.map(
    (sender) => names.get(sender) ?? (sender.includes("@") ? sender : null),
  );
  return { type: "invited", by: inviters[0] ?? null, invitedBy: distinct(inviters) };
}
/** Active after the first verified visit, which a used link, a comment or a first-visit mark also prove. */
function visitorStatus({ views, opened, commented }: VisitorTotal): Visitor["status"] {
  return views > 0 || opened || commented ? "active" : "invited";
}

/** Everyone outside the team with an invitation, a visit or a comment on the workspace's pages, or on one of them. */
export async function visitorRows(
  db: Db,
  env: AppEnv["Bindings"],

  { workspaceId, actor, workspaceLabel, site }: VisitorScope,
): Promise<{ rows: Visitor[]; byId: Map<string, Site>; pagesViewed: number }> {
  const scope = reportScope(workspaceId, actor.id, site);
  const [pages, members, records] = await Promise.all([
    db.select().from(sites).where(scope),
    teamEmails(db, workspaceId),
    visitorRecords(db, scope),
  ]);
  if (site !== undefined && pages.length === 0) throw notFound("No such site");
  const byId = new Map(pages.map((p) => [p.id, p]));
  const team = new Set(members.map((r) => r.member.email.toLowerCase()));
  const acc = visitorTotals(records, { team, byId, actor });
  const { names, inviters } = await visitorNames(db, acc);
  const rows = [...acc.values()].map((visitor) => {
    const lastSite = visitor.lastSite ? byId.get(visitor.lastSite) : undefined;
    return {
      email: visitor.email,
      name: names.get(visitor.email) ?? null,
      status: visitorStatus(visitor),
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
