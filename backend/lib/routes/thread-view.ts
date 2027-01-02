import type { Comment } from "../../db/schema";
import type { ThreadSchema } from "../contracts/comments";
import type { z } from "../helpers/openapi";
import { isMine } from "./comment-author";
import type { Viewer } from "./comment-team";
import { emailFor } from "./email-for";
import { isTeam } from "./team-author";

function author(
  viewer: Viewer,
  c: Comment,
): { email: string; name: string | null; team: boolean; you: boolean } {
  return {
    email: emailFor(viewer, c.authorEmail),
    name: c.authorName,
    team: isTeam(viewer, c),
    you: isMine(viewer.who, c),
  };
}

/** Serialize the root comment and its visible replies for one viewer. */

export function threadView(
  viewer: Viewer,
  root: Comment,
  replies: Comment[],
): z.infer<typeof ThreadSchema> {
  return {
    id: root.id,
    siteId: root.siteId,
    author: author(viewer, root),
    body: root.body,
    path: root.path,
    pin: root.pinX != null && root.pinY != null ? { x: root.pinX / 1000, y: root.pinY } : null,
    version: root.version,
    internal: root.internal,
    resolved: Boolean(root.resolvedAt),
    resolvedAt: root.resolvedAt?.toISOString() ?? null,
    replies: replies.map((reply) => ({
      id: reply.id,
      author: author(viewer, reply),
      body: reply.body,
      createdAt: reply.createdAt.toISOString(),
      editedAt: reply.updatedAt?.toISOString() ?? null,
    })),
    createdAt: root.createdAt.toISOString(),
    editedAt: root.updatedAt?.toISOString() ?? null,
  };
}
