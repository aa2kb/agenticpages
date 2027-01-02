import { check } from "./check";

const isCounts = check.object({
  views: check.number,
  matched: check.number,
  clicks: check.nullable(check.number),
});
const nullableNumber = check.nullable(check.number);
const nullableText = check.nullable(check.text);
const isFolderComments = check.object({
  folder: check.nullable(check.object({ name: check.text })),
  threads: check.number,
  replies: check.number,
  open: check.number,
  resolved: check.number,
});
/** Fields used by analytics commands. Additional fields pass through unchanged. */
export const analyticsReplies = {
  analyticsDashboard: check.object({
    source: check.text,
    days: check.number,
    total: check.nullable(isCounts),
    previous: check.nullable(isCounts),
    items: check.list(
      check.both(isCounts, check.object({ label: check.text, openThreads: nullableNumber })),
    ),
    nextCursor: check.nullable(check.text),
  }),
  analyticsReport: check.object({
    items: check.list(check.dictionary(check.cell)),
    nextCursor: check.nullable(check.text),
    days: check.number,
    enabled: check.boolean,
  }),
  analyticsWorkspace: check.object({
    days: check.number,
    analyticsEnabled: check.optional(check.boolean),
    totals: check.dictionary(check.number),
    topPages: check.list(
      check.object({
        page: check.object({ name: check.text }),
        views: check.number,
        visitors: check.number,
        comments: check.number,
      }),
    ),
    people: check.list(
      check.object({
        email: check.text,
        name: nullableText,
        pages: check.number,
        views: check.number,
        comments: check.number,
      }),
    ),
    readerMix: check.object({ team: check.number, guests: check.number, anonymous: check.number }),
    commentsByFolder: check.optional(check.list(isFolderComments)),
  }),
  sitesStats: check.object({
    totals: check.optional(
      check.object({
        views: check.number,
        visitors: check.number,
        comments: check.number,
        openComments: check.number,
      }),
    ),
    readers: check.optional(
      check.list(
        check.object({
          email: check.text,
          name: nullableText,
          team: check.boolean,
          views: check.number,
          lastAt: check.text,
        }),
      ),
    ),
  }),
} as const;
