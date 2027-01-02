import type { Folder, Site, User } from "../../db/schema";
import { atLeast } from "../services/permissions";
import { isOwnDrive } from "./is-own-drive";
import type { PageEntry } from "./page-items";
import type { SharedItems } from "./shared-items";

type Selection = { fRows: Folder[]; pRows: PageEntry[] };
export type SearchInput = {
  view: string;
  open: Folder | null;
  user: User;
  visibleFolders: Folder[];
  allPages: PageEntry[];
  starredIds: Set<string>;
  /** What the chosen sharing view holds, or null in every other view. */
  shared: SharedItems | null;
};
type Filters = { q?: string | undefined; mine?: string | undefined; type?: string | undefined };
const pageKinds: ReadonlySet<string> = new Set(["page", "presentation", "website", "app"]);

/** Whether the open folder lists the page. The caller's Personal Drive also holds their pages without a folder. */
function isInside(open: Folder, { folderId, ownerId }: Site, userId: string): boolean {
  return folderId === null ? ownerId === userId && isOwnDrive(open, userId) : folderId === open.id;
}
function topLevel(input: SearchInput, pages: PageEntry[]): Selection {
  const { open, visibleFolders, user } = input;
  const fRows = visibleFolders.filter((folderRow) =>
    open
      ? folderRow.parentId === open.id
      : !folderRow.parentId || !visibleFolders.some((p) => p.id === folderRow.parentId),
  );
  const pRows = pages.filter((row) =>
    open
      ? isInside(open, row.site, user.id)
      : !row.site.folderId ||
        visibleFolders.some(
          (folderRow) => isOwnDrive(folderRow, user.id) && folderRow.id === row.site.folderId,
        ) ||
        !visibleFolders.some((f) => f.id === row.site.folderId),
  );

  return { fRows, pRows };
}
function byView(input: SearchInput, search: string): Selection {
  const { allPages, visibleFolders, view, starredIds, shared, open } = input;
  const active = allPages.filter((r) => !r.site.archivedAt);
  if (shared) {
    const pages = active.filter((r) => shared.pages.has(r.site.id));
    return {
      fRows: visibleFolders.filter((f) => shared.folders.has(f.id)),
      pRows: [...pages, ...shared.external],
    };
  }
  if (view === "archive") {
    return {
      fRows: [],
      pRows: allPages.filter((r) => r.site.archivedAt && atLeast(r.role, "edit")),
    };
  }
  if (view === "starred") {
    return {
      fRows: visibleFolders.filter((f) => starredIds.has(`folder:${f.id}`)),
      pRows: active.filter((r) => starredIds.has(`page:${r.site.id}`)),
    };
  }
  if (view === "sites") return { fRows: [], pRows: active };
  // A search from the top level covers every page and folder the caller can open.
  return search && !open ? { fRows: visibleFolders, pRows: active } : topLevel(input, active);
}
/** Choose the pages and folders for the requested directory view and filters. */

export function directorySelection(input: SearchInput, query: Filters): Selection {
  const { user } = input;
  const search = query.q?.toLowerCase() ?? "";
  const { fRows, pRows } = byView(input, search);
  const mine = (ownerId: string): boolean => query.mine !== "true" || ownerId === user.id;
  const isFolder = query.type === "folder" || query.type === "drive";
  const isPage = query.type !== undefined && pageKinds.has(query.type);
  const wanted = ({ name, kind, ownerId, subdomain }: Site): boolean =>
    mine(ownerId) &&
    (!isPage || kind === query.type) &&
    (name.toLowerCase().includes(search) || subdomain.includes(search));
  return {
    fRows: isPage
      ? []
      : fRows.filter(
          ({ ownerId, kind, name }) =>
            mine(ownerId) &&
            (!isFolder || kind === query.type) &&
            name.toLowerCase().includes(search),
        ),
    pRows: isFolder ? [] : pRows.filter(({ site }) => wanted(site)),
  };
}
