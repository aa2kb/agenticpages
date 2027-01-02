import { check } from "./check";

const isPerson = check.object({ email: check.text, name: check.nullable(check.text) });
const isPageItem = check.object({
  id: check.text,
  name: check.text,
  subdomain: check.text,
  url: check.text,
  viewerUrl: check.text,
  kind: check.text,
  folderName: check.nullable(check.text),
  owner: isPerson,
  accessLevel: check.text,
  guestCount: check.number,
  commentCount: check.number,
  openComments: check.number,
  starred: check.boolean,
  role: check.text,
  updatedAt: check.text,
});
const isFolderItem = check.object({
  id: check.text,
  name: check.text,
  kind: check.text,
  owner: isPerson,
  role: check.text,
  memberCount: check.number,
  pageCount: check.number,
  starred: check.boolean,
  updatedAt: check.text,
});
const isPaging = check.object({ page: check.number, pages: check.number });
const isOpenPage = check.object({
  name: check.text,
  viewerUrl: check.text,
  url: check.text,
  version: check.optional(check.nullable(check.number)),
});
/** Fields used by directory commands. Additional fields pass through unchanged. */
export const directoryReplies = {
  pagesRows: check.object({
    pages: check.list(
      check.object({
        id: check.text,
        name: check.text,
        role: check.text,
        updatedAt: check.text,
      }),
    ),
    page: isPaging,
  }),
  pagesMetrics: check.object({
    source: check.text,
    items: check.list(check.both(check.object({ id: check.text }), check.record)),
  }),
  pagesList: check.object({
    breadcrumb: check.list(check.object({ name: check.text })),
    folders: check.list(isFolderItem),
    pages: check.list(isPageItem),
  }),
  pagesOpen: check.object({
    access: check.text,
    role: check.text,
    page: check.nullable(isOpenPage),
    comments: check.object({ enabled: check.boolean, count: check.number }),
  }),
  dashboard: check.object({
    stats: check.object({
      myPages: check.number,
      views: check.number,
      openComments: check.number,
      starred: check.number,
    }),
    continue: check.list(check.both(isPageItem, check.object({ lastOpenedAt: check.text }))),
    recentComments: check.list(
      check.object({
        pageName: check.text,
        authorEmail: check.text,
        authorName: check.nullable(check.text),
        body: check.text,
        createdAt: check.text,
      }),
    ),
    shared: check.list(isPageItem),
  }),
  drivesList: check.object({
    drives: check.list(
      check.object({
        id: check.text,
        name: check.text,
        role: check.text,
        memberCount: check.number,
        owner: check.optional(isPerson),
      }),
    ),
  }),
  drivesJoin: check.object({ ok: check.boolean }),
  foldersList: check.object({ folders: check.list(isFolderItem), page: isPaging }),
  folderDetail: check.object({ folder: isFolderItem }),
  foldersGet: check.object({
    folder: isFolderItem,
    breadcrumb: check.optional(check.list(check.object({ name: check.text }))),
    members: check.list(
      check.object({
        id: check.text,
        email: check.text,
        name: check.nullable(check.text),
        role: check.text,
      }),
    ),
  }),
  foldersShare: check.object({
    member: check.object({ id: check.text, email: check.text, role: check.text }),
  }),
  foldersRole: check.object({ member: check.object({ email: check.text, role: check.text }) }),
} as const;
