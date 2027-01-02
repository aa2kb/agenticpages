import type { Comment } from "../../db/schema";
import { atLeast } from "../services/permissions";
import { isMine } from "./comment-author";
import type { Viewer } from "./comment-team";
import { isTeam } from "./team-author";

const canEdit = (viewer: Viewer): boolean => atLeast(viewer.role, "edit");

// In `own` mode people see their own comments and the team's, threads and replies alike.
const mayRead = (viewer: Viewer, comment: Comment): boolean =>
  canEdit(viewer) ||
  viewer.visibility === "all" ||
  isMine(viewer.who, comment) ||
  isTeam(viewer, comment);

/**
 * The one rule for who sees a comment. Its thread decides first: an internal or hidden thread takes
 * its replies with it. `visibleCommentCounts` is the same rule in SQL. Change both together.
 */
export const seesComment = (viewer: Viewer, root: Comment, comment: Comment = root): boolean =>
  (canEdit(viewer) || !root.internal) && mayRead(viewer, root) && mayRead(viewer, comment);
