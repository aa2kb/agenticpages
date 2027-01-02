import { check } from "./check";
import { isPage } from "./site";

const isPerson = check.object({ email: check.text, name: check.nullable(check.text) });
const isThread = check.object({
  id: check.text,
  author: check.both(isPerson, check.object({ team: check.boolean, you: check.boolean })),
  body: check.text,
  path: check.nullable(check.text),
  version: check.optional(check.nullable(check.number)),
  internal: check.boolean,
  resolved: check.boolean,
  createdAt: check.text,
  replies: check.list(
    check.object({ id: check.text, author: isPerson, body: check.text, createdAt: check.text }),
  ),
});
const isVisitor = check.object({
  email: check.text,
  name: check.nullable(check.text),
  status: check.text,
  source: check.object({
    type: check.text,
    by: check.nullable(check.text),
    invitedBy: check.optional(check.list(check.text)),
  }),
  lastPage: check.nullable(check.object({ name: check.text })),
  pages: check.number,
  views: check.number,
  comments: check.number,
  lastSeenAt: check.nullable(check.text),
});
/** Fields used by discussion commands. Additional fields pass through unchanged. */
export const discussionReplies = {
  commentsList: check.object({ enabled: check.boolean, threads: check.list(isThread) }),
  threadDetail: check.object({ thread: isThread }),
  commentsInbox: check.object({
    stats: check.object({ open: check.number, internal: check.number, resolved: check.number }),
    groups: check.list(
      check.object({
        page: check.object({ name: check.text, viewerUrl: check.text }),
        open: check.number,
        total: check.number,
        threads: check.list(isThread),
      }),
    ),
  }),
  visitorsList: check.object({
    stats: check.object({ active: check.number, invited: check.number, views: check.number }),
    visitors: check.list(isVisitor),
  }),
  visitorsGet: check.object({
    visitor: isVisitor,
    pages: check.list(
      check.object({
        page: check.object({ name: check.text }),
        views: check.number,
        lastAt: check.nullable(check.text),
        comments: check.number,
        invited: check.boolean,
      }),
    ),
    recentComments: check.list(
      check.object({
        page: check.object({ name: check.text }),
        body: check.text,
        createdAt: check.text,
      }),
    ),
  }),
  visitorsComments: check.object({
    comments: check.list(
      check.object({
        id: check.text,
        parentId: check.nullable(check.text),
        page: check.object({ name: check.text }),
        path: check.nullable(check.text),
        body: check.text,
        resolved: check.boolean,
        createdAt: check.text,
        url: check.text,
      }),
    ),
    page: isPage,
  }),
  visitorsTimeline: check.object({
    items: check.list(
      check.object({
        at: check.number,
        type: check.text,
        siteName: check.text,
        device: check.nullable(check.text),
        browser: check.nullable(check.text),
        platform: check.nullable(check.text),
        path: check.nullable(check.text),
        target: check.nullable(check.text),
        version: check.nullable(check.number),
        commentId: check.nullable(check.text),
      }),
    ),
    nextCursor: check.nullable(check.text),
  }),
} as const;
