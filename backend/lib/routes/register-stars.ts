import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";

import { stars } from "../../db/schema";
import { addStar, removeStar } from "../contracts/folder-members";
import { requirePage } from "../services/sites";
import type { AppEnv } from "../types";
import { loadFolder } from "./load-folder";

/** Register starring and unstarring pages and folders. */

export function registerStars(api: OpenAPIHono<AppEnv>): void {
  api.openapi(addStar, async (c) => {
    const { type, id } = c.req.valid("json");
    const db = c.get("db");
    const user = c.get("user");
    if (type === "folder") await loadFolder(c, id, "view");
    else await requirePage(c, id, "view");
    await db
      .insert(stars)
      .values({ userId: user.id, itemType: type, itemId: id })
      .onConflictDoNothing();
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(removeStar, async (c) => {
    const { type, id } = c.req.valid("param");
    await c
      .get("db")
      .delete(stars)
      .where(
        and(eq(stars.userId, c.get("user").id), eq(stars.itemType, type), eq(stars.itemId, id)),
      );
    return c.json({ ok: true as const }, 200);
  });
}
