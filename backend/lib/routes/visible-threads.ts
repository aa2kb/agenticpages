import type { Comment } from "../../db/schema";
import type { Viewer } from "./comment-team";
import { visibleThread } from "./visible-thread";
import type { Thread } from "./visible-thread";

type Status = "open" | "resolved" | "all";

function repliesByParent(rows: Comment[]): Map<string, Comment[]> {
  const byParent = new Map<string, Comment[]>();
  for (const commentRow of rows) {
    if (commentRow.parentId) {
      byParent.set(commentRow.parentId, [...(byParent.get(commentRow.parentId) ?? []), commentRow]);
    }
  }
  return byParent;
}
function matchesStatus(root: Comment, status: Status): boolean {
  return status === "all" || (status === "resolved") === Boolean(root.resolvedAt);
}

/** Threads one viewer may see on one page, never with a hint that there are others. */
export function visibleThreads(
  viewer: Viewer,
  rows: Comment[],
  status: Status = "all",
): { threads: Thread[]; hidden: 0 } {
  const byParent = repliesByParent(rows);
  const threads: Thread[] = [];
  for (const root of rows.filter((row) => !row.parentId)) {
    const thread = visibleThread(viewer, root, byParent.get(root.id) ?? []);
    if (thread && matchesStatus(root, status)) threads.push(thread);
  }
  return { threads, hidden: 0 };
}
