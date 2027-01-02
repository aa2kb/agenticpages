import type { OpenAPIHono } from "@hono/zod-openapi";

import { listComments } from "../contracts/comments";
import type { AppEnv } from "../types";
import { registerAddComment } from "./comment-add";
import { registerChangeComment } from "./comment-change";
import { registerInbox } from "./comment-inbox";
import { openPage } from "./open-comment-page";
import { pageComments } from "./page-comments";
import { visibleThreads } from "./visible-threads";

export { ThreadSchema } from "../contracts/comments";

export { commentCountsByEmail } from "./comment-counts";

/** Register thread reads, comment changes and the workspace inbox. */
export function registerComments(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listComments, async (c) => {
    const { id } = c.req.valid("param");
    const { status } = c.req.valid("query");
    const { site, ws, viewer } = await openPage(c, id);
    const enabled = site.commentsEnabled && (ws?.commentsEnabled ?? true);
    const { visibility } = viewer;
    c.header("cache-control", "private, no-store");
    if (!enabled) return c.json({ enabled, visibility, hidden: 0, threads: [] }, 200);
    const rows = await pageComments(c.get("db"), [site.id]);
    return c.json({ enabled, visibility, ...visibleThreads(viewer, rows, status) }, 200);
  });
  registerAddComment(api);
  registerChangeComment(api);
  registerInbox(api);
}
