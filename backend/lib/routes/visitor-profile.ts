import type { getVisitorResponse200, PageRef, VisitorSchema } from "../contracts/visitors";
import type { z } from "../helpers/openapi";
import type { DetailRows } from "./visitor-details";

type Profile = z.infer<typeof getVisitorResponse200>;
export type PageReference = z.infer<typeof PageRef>;
type PageOf = (site: string) => PageReference;

const readingOf = (
  visit: DetailRows["visits"][0] | undefined,
): Pick<Profile["pages"][0], "views" | "firstAt" | "lastAt"> => ({
  views: visit?.views ?? 0,
  firstAt: visit?.firstAt.toISOString() ?? null,
  lastAt: visit?.lastAt.toISOString() ?? null,
});

function pageSummary(
  id: string,
  { visits, shares, cms }: DetailRows,
  page: PageOf,
): Profile["pages"][0] {
  const share = shares.find((row) => row.siteId === id);
  return {
    page: page(id),
    ...readingOf(visits.find((row) => row.siteId === id)),
    comments: cms.filter((comment) => comment.siteId === id).length,
    role: share?.role ?? null,
    invitedAt: share?.createdAt.toISOString() ?? null,
    invited: share !== undefined,
  };
}

/** The visitor's pages, last opened first, and the last 10 comments. */
export function visitorProfile(
  { sites }: z.infer<typeof VisitorSchema>,
  rows: DetailRows,
  page: PageOf,
): Pick<Profile, "pages" | "recentComments"> {
  return {
    pages: sites
      .map(({ id }) => pageSummary(id, rows, page))
      .toSorted((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? "")),
    recentComments: rows.cms.slice(0, 10).map((comment) => ({
      id: comment.id,
      page: page(comment.siteId),
      body: comment.body,
      createdAt: comment.createdAt.toISOString(),
    })),
  };
}
