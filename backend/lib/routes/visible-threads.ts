import type { Comment } from "../../db/schema";
import { atLeast } from "../services/permissions";
import { isMine } from "./comment-author";
import type { Viewer } from "./comment-team";
import { isTeam } from "./team-author";
import { threadView } from "./thread-view";

function repliesByParent(rows: Comment[]): Map<string, Comment[]> {
  const byParent = new Map<string, Comment[]>();
  for (const commentRow of rows) {
    if (commentRow.parentId) {
      byParent.set(commentRow.parentId, [...(byParent.get(commentRow.parentId) ?? []), commentRow]);
    }
  }
  return byParent;
}
function matchesStatus(root: Comment, status: "open" | "resolved" | "all"): boolean {
  return status === "all" || (status === "resolved") === Boolean(root.resolvedAt);
}
/** Threads one viewer may see on one page, with the count of hidden ones. */

export function visibleThreads(
  viewer: Viewer,
  rows: Comment[],
  { visibility, status }: { visibility: "own" | "all"; status: "open" | "resolved" | "all" },
): { threads: ReturnType<typeof threadView>[]; hidden: number } {
  const editor = atLeast(viewer.role, "edit");
  const roots = rows.filter((r) => !r.parentId);
  const byParent = repliesByParent(rows);
  const sees = (c: Comment): boolean =>
    editor || visibility === "all" || isMine(viewer.who, c) || isTeam(viewer, c);
  let hidden = 0;
  const threads = [];
  for (const root of roots) {
    if (root.internal && !editor) continue;
    if (!sees(root)) {
      hidden++;
      continue;
    }
    if (!matchesStatus(root, status)) continue;
    const replies = (byParent.get(root.id) ?? [])
      .filter((reply) => sees(reply))
      .toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    threads.push(threadView(viewer, root, replies));
  }
  return { threads, hidden };
}
