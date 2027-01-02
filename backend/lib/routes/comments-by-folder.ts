import type { comments, Folder, Site } from "../../db/schema";
import type { getWorkspaceAnalyticsResponse200 } from "../contracts/workspace-analytics";
import type { z } from "../helpers/openapi";

type FolderComments = z.infer<typeof getWorkspaceAnalyticsResponse200>["commentsByFolder"];

/** Group the comments of a period by the folder of their page, the busiest folder first. */
export function commentsByFolder(
  recent: (typeof comments.$inferSelect)[],
  pages: Map<string, Site>,
  folders: Map<string, Folder>,
): FolderComments {
  const groups = new Map<string | null, FolderComments[0]>();
  for (const comment of recent) {
    const folder = folders.get(pages.get(comment.siteId)?.folderId ?? "");
    const key = folder?.id ?? null;
    const group = groups.get(key) ?? {
      folder: folder ? { id: folder.id, name: folder.name, kind: folder.kind } : null,
      threads: 0,
      replies: 0,
      open: 0,
      resolved: 0,
    };
    groups.set(key, group);
    if (comment.parentId === null) {
      group.threads++;
      if (comment.resolvedAt === null) group.open++;
      else group.resolved++;
    } else {
      group.replies++;
    }
  }
  return [...groups.values()].toSorted(
    (one, other) =>
      other.threads + other.replies - (one.threads + one.replies) ||
      (one.folder?.name ?? "").localeCompare(other.folder?.name ?? ""),
  );
}
