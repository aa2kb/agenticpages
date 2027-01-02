import type { Folder } from "../../db/schema";

type Breadcrumb = { id: string; name: string; kind: "folder" | "drive" };

/** The trail to an open folder, outermost first. It starts at the first folder the caller can open. */
export function breadcrumbs(open: Folder | null, visibleFolders: readonly Folder[]): Breadcrumb[] {
  const trail: Breadcrumb[] = [];
  let current = open ?? undefined;
  while (current) {
    const { id, name, kind, parentId } = current;
    trail.unshift({ id, name, kind });
    current = visibleFolders.find((folder) => folder.id === parentId);
  }
  return trail;
}
