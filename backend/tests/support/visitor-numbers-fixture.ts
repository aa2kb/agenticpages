import type { z } from "zod";

import { comments, pageViewDays, pageVisits, siteShares } from "../../db/schema";
import { listVisitorCommentsResponse200 } from "../../lib/contracts/visitor-comments";
import { getVisitorResponse200, listVisitorsResponse200 } from "../../lib/contracts/visitors";
import { getWorkspaceAnalyticsResponse200 } from "../../lib/contracts/workspace-analytics";
import type { TestResponse } from "./harness";
import { team } from "./team-fixture";

export const guest = "ana@client.test";
const DAY_MS = 86_400_000;
export const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY_MS);

type Team = Awaited<ReturnType<typeof team>>;
type CommentRow = Partial<typeof comments.$inferInsert> & { id: string; siteId: string };
type Visit = { siteId: string; email?: string; days: number[] };
type Writers = {
  comment: (...rows: CommentRow[]) => Promise<void>;
  visit: (visit: Visit) => Promise<void>;
  share: (row: typeof siteShares.$inferInsert) => Promise<void>;
};
type Readers = {
  get: (path: string, key?: string) => Promise<TestResponse>;
  list: (query?: string) => Promise<z.infer<typeof listVisitorsResponse200>>;
  panel: (query?: string) => Promise<z.infer<typeof getVisitorResponse200>>;
  discussion: (query?: string) => Promise<z.infer<typeof listVisitorCommentsResponse200>>;
  analytics: (query?: string) => Promise<z.infer<typeof getWorkspaceAnalyticsResponse200>>;
};

function writers({ h: harness }: Team): Writers {
  return {
    async comment(...rows) {
      await harness.db
        .insert(comments)
        .values(rows.map((row) => ({ authorEmail: guest, body: `Text of ${row.id}`, ...row })));
    },
    /** One view on each of the given days, stored like the viewer stores it. */
    async visit({ siteId, email = guest, days }) {
      await harness.db.insert(pageVisits).values({
        siteId,
        email,
        views: days.length,
        firstAt: daysAgo(Math.max(...days)),
        lastAt: daysAgo(Math.min(...days)),
      });
      await harness.db.insert(pageViewDays).values(
        days.map((age) => ({
          siteId,
          day: daysAgo(age).toISOString().slice(0, 10),
          visitor: email,
          known: true,
          views: 1,
        })),
      );
    },
    async share(row) {
      await harness.db.insert(siteShares).values(row);
    },
  };
}
function readers({ h: harness, ws, owner }: Team): Readers {
  const getInWorkspace = (path: string, key = owner.key): Promise<TestResponse> =>
    harness.get(`/api/workspaces/${ws.id}${path}`, { key });
  const person = `/visitors/${guest}`;
  return {
    get: getInWorkspace,
    list: async (query = "") =>
      listVisitorsResponse200.parse((await getInWorkspace(`/visitors?${query}`)).data),
    panel: async (query = "") =>
      getVisitorResponse200.parse((await getInWorkspace(`${person}?${query}`)).data),
    discussion: async (query = "") =>
      listVisitorCommentsResponse200.parse(
        (await getInWorkspace(`${person}/comments?${query}`)).data,
      ),
    analytics: async (query = "") =>
      getWorkspaceAnalyticsResponse200.parse((await getInWorkspace(`/analytics?${query}`)).data),
  };
}
/** A team workspace, writers for the stored visits and comments, and readers for every number. */
export async function visitorNumbers(): Promise<Team & Writers & Readers> {
  const base = await team();
  return { ...base, ...writers(base), ...readers(base) };
}
