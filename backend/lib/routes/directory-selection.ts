import type { Folder, Site, User } from "../../db/schema";
import { atLeast, folderRole } from "../services/permissions";
import type { AccessCtx, PageRole } from "../services/permissions";

type Entry = { site: Site; role: PageRole };
type Selection = { fRows: Folder[]; pRows: Entry[] };
export type SearchInput = {
  view: string;
  open: Folder | null;
  user: User;
  ctx: AccessCtx;
  visibleFolders: Folder[];
  allFolders: Folder[];
  allPages: Entry[];
  starredIds: Set<string>;
  myShareCount: Set<string>;
  folderHasMembers: Set<string>;
};
const pageKinds: ReadonlySet<string> = new Set(["page", "presentation", "website", "app"]);

function sharedSelection(input: SearchInput, pages: Entry[]): Selection {
  const { ctx, allFolders, user, visibleFolders, view, folderHasMembers, myShareCount } = input;
  const sharedToMe = (pageSite: Site): boolean =>
    pageSite.ownerId !== user.id &&
    (ctx.shareRoles.has(pageSite.id) ||
      (pageSite.folderId
        ? folderRole(ctx, pageSite.folderId) !== "none" &&
          !allFolders.some((f) => f.id === pageSite.folderId && f.ownerId === user.id)
        : false));

  const withMe = view === "shared" || view === "shared-with-me";
  const byMe = view === "shared" || view === "shared-by-me";
  const fRows = visibleFolders.filter(
    (folderRow) =>
      (withMe &&
        folderRow.ownerId !== user.id &&
        folderRole(ctx, folderRow.id) !== "none" &&
        !(
          folderRow.parentId &&
          visibleFolders.some((p) => p.id === folderRow.parentId && p.ownerId !== user.id)
        )) ||
      (byMe && folderRow.ownerId === user.id && folderHasMembers.has(folderRow.id)),
  );
  const pRows = pages.filter(
    (row) =>
      (withMe &&
        sharedToMe(row.site) &&
        !(row.site.folderId && fRows.some((f) => f.id === row.site.folderId))) ||
      (byMe &&
        row.site.ownerId === user.id &&
        (myShareCount.has(row.site.id) || row.site.accessLevel !== "private")),
  );

  return { fRows, pRows };
}
function topLevel(input: SearchInput, pages: Entry[]): Selection {
  const { open, visibleFolders, user } = input;
  const fRows = visibleFolders.filter((folderRow) =>
    open
      ? folderRow.parentId === open.id
      : !folderRow.parentId || !visibleFolders.some((p) => p.id === folderRow.parentId),
  );
  const pRows = pages.filter((row) =>
    open
      ? row.site.folderId === open.id
      : !row.site.folderId ||
        visibleFolders.some(
          (folderRow) =>
            folderRow.personal &&
            folderRow.ownerId === user.id &&
            folderRow.kind === "drive" &&
            folderRow.id === row.site.folderId,
        ) ||
        !visibleFolders.some((f) => f.id === row.site.folderId),
  );

  return { fRows, pRows };
}
function byView(input: SearchInput, search: string | undefined): Selection {
  const { allPages, visibleFolders, view, starredIds } = input;
  let fRows: Folder[] = [];
  let pRows = allPages.filter((r) => !r.site.archivedAt);

  if (view === "archive") {
    pRows = allPages.filter((r) => r.site.archivedAt && atLeast(r.role, "edit"));
  } else if (search) {
    fRows = visibleFolders.filter((f) => f.name.toLowerCase().includes(search));
    pRows = pRows.filter(
      (r) => r.site.name.toLowerCase().includes(search) || r.site.subdomain.includes(search),
    );
  } else if (view === "starred") {
    fRows = visibleFolders.filter((f) => starredIds.has(`folder:${f.id}`));
    pRows = pRows.filter((r) => starredIds.has(`page:${r.site.id}`));
  } else if (view === "all") {
    return topLevel(input, pRows);
  } else if (view !== "sites") return sharedSelection(input, pRows);
  return { fRows, pRows };
}
/** Choose the pages and folders for the requested directory view and filters. */

export function directorySelection(
  input: SearchInput,
  query: { q?: string | undefined; mine?: string | undefined; type?: string | undefined },
): Selection {
  const { user } = input;
  let { fRows, pRows } = byView(input, query.q?.toLowerCase());
  if (query.mine === "true") {
    fRows = fRows.filter((f) => f.ownerId === user.id);
    pRows = pRows.filter((r) => r.site.ownerId === user.id);
  }
  if (query.type) {
    if (query.type === "folder" || query.type === "drive") {
      fRows = fRows.filter((f) => f.kind === query.type);
      pRows = [];
    } else if (pageKinds.has(query.type)) {
      fRows = [];
      pRows = pRows.filter((r) => r.site.kind === query.type);
    }
  }

  return { fRows, pRows };
}
