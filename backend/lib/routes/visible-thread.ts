import type { Comment } from "../../db/schema";
import type { ThreadSchema } from "../contracts/comments";
import type { z } from "../helpers/openapi";
import type { Viewer } from "./comment-team";
import { seesComment } from "./sees-comment";
import { threadView } from "./thread-view";

export type Thread = z.infer<typeof ThreadSchema>;

/** One thread as this viewer sees it, or null when it is hidden. Its replies run oldest first. */
export function visibleThread(viewer: Viewer, root: Comment, replies: Comment[]): Thread | null {
  if (!seesComment(viewer, root)) return null;
  const seen = replies
    .filter((reply) => seesComment(viewer, root, reply))
    .toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return threadView(viewer, root, seen);
}
