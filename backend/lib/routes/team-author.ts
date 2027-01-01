import type { Comment } from "../../db/schema";
import type { Viewer } from "./comment-team";

/** Check whether the author belongs to the page team. */

export const isTeam = (viewer: Pick<Viewer, "teamIds" | "teamEmails">, c: Comment): boolean =>
  (c.authorUserId != null && c.authorUserId !== "" && viewer.teamIds.has(c.authorUserId)) ||
  viewer.teamEmails.has(c.authorEmail.toLowerCase());
