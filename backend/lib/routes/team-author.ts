import type { Comment } from "../../db/schema";
import type { Viewer } from "./comment-team";

/** Check whether the author belongs to the page team: the workspace's members and the page's owner. */
export const isTeam = (viewer: Viewer, { authorUserId, authorEmail }: Comment): boolean =>
  (Boolean(authorUserId) &&
    (authorUserId === viewer.ownerId || viewer.teamIds.has(authorUserId ?? ""))) ||
  viewer.teamEmails.has(authorEmail.toLowerCase());
