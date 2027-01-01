import type { comments, Site } from "../../db/schema";
import type { getWorkspaceAnalyticsResponse200 } from "../contracts/workspace-analytics";
import type { z } from "../helpers/openapi";
import { requireRow } from "../helpers/require-row";
import type { AppEnv } from "../types";
import { pageRef } from "./page-ref";

type Analytics = z.infer<typeof getWorkspaceAnalyticsResponse200>;
type Counts = Map<string, { views: number; visitors: Set<string> }>;
type PageContext = {
  byId: Map<string, Site>;
  env: AppEnv["Bindings"];
  workspaceLabel: string | null;
};
/** Group recent comments and all thread states for the workspace page rankings. */

export function aggregateComments(
  cms: (typeof comments.$inferSelect)[],
  { fromDate, pageAgg }: { fromDate: Date; pageAgg: Counts },
  { env, byId, workspaceLabel }: PageContext,
): {
  recentCms: (typeof comments.$inferSelect)[];
  topPages: Analytics["topPages"];
  commentsByPage: Analytics["commentsByPage"];
} {
  const recentCms = cms.filter((m) => m.createdAt >= fromDate);
  const cmByPage = new Map<string, number>();
  for (const comment of recentCms) {
    cmByPage.set(comment.siteId, (cmByPage.get(comment.siteId) ?? 0) + 1);
  }

  const topPages = [...pageAgg.entries()]
    .map(([id, aggregate]) => ({
      page: pageRef(env, requireRow(byId.get(id)), workspaceLabel),
      views: aggregate.views,
      visitors: aggregate.visitors.size,
      comments: cmByPage.get(id) ?? 0,
    }))
    .toSorted((a, b) => b.views - a.views)
    .slice(0, 10);

  const roots = cms.filter((m) => !m.parentId);
  const cbp = new Map<string, { open: number; resolved: number }>();
  for (const comment of roots) {
    const commentTotals = cbp.get(comment.siteId) ?? { open: 0, resolved: 0 };
    if (comment.resolvedAt) commentTotals.resolved++;
    else commentTotals.open++;
    cbp.set(comment.siteId, commentTotals);
  }
  const commentsByPage = [...cbp.entries()]
    .map(([id, commentTotals]) => ({
      page: pageRef(env, requireRow(byId.get(id)), workspaceLabel),
      ...commentTotals,
    }))
    .toSorted((a, b) => b.open + b.resolved - (a.open + a.resolved))
    .slice(0, 10);

  return { recentCms, topPages, commentsByPage };
}
