import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, isNull, count, desc, eq, like, or } from "drizzle-orm";

import { users } from "../../db/schema";
import { badRequest, notFound } from "../helpers/errors";
import { defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { PageMetaSchema, PageQuery, UserSchema, pageMeta } from "../helpers/schemas";
import { requireAdmin } from "../middleware/auth";
import { userView } from "../services/users";
import type { AppEnv } from "../types";
import { registerApps } from "./register-apps";

const listUsers = defineOp({
  method: "get",
  path: "/api/users",
  operationId: "listUsers",
  summary: "List users",
  tags: ["Admin"],
  access: "admin",
  cli: "users list",
  cliExample: "agenticpages users list --search ann",
  request: { query: PageQuery.extend({ search: z.string().trim().max(100).optional() }) },
  responses: { 200: jsonResponse(z.object({ users: z.array(UserSchema), page: PageMetaSchema })) },
});
const setAdmin = defineOp({
  method: "patch",
  path: "/api/users/{id}/admin",
  operationId: "setUserAdmin",
  summary: "Make someone an admin or not",
  tags: ["Admin"],
  access: "admin",
  cli: "users admin",
  cliExample: "agenticpages users admin us_xxx --on",
  request: {
    params: z.object({ id: idParam("id", "us_a1b2c3d4e5f6g7h8") }),
    body: jsonBody(z.object({ isAdmin: z.boolean() })),
  },
  responses: { 200: jsonResponse(z.object({ user: UserSchema })) },
});

function registerUsers(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listUsers, async (c) => {
    const { page, limit, search } = c.req.valid("query");
    const where = and(
      isNull(users.deletedAt),
      search
        ? or(
            like(users.email, `%${search.toLowerCase()}%`),
            like(users.firstName, `%${search}%`),
            like(users.lastName, `%${search}%`),
          )
        : undefined,
    );
    const db = c.get("db");
    const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(users).where(where);
    const rows = await db
      .select()
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt))
      .limit(limit)
      .offset((page - 1) * limit);
    return c.json(
      { users: rows.map((user) => userView(user)), page: pageMeta(total, page, limit) },
      200,
    );
  });

  api.openapi(setAdmin, async (c) => {
    const { id } = c.req.valid("param");
    const { isAdmin } = c.req.valid("json");
    if (id === c.get("user").id && !isAdmin) {
      throw badRequest("You can't remove your own admin access", "cannot_demote_self");
    }
    const [row] = await c
      .get("db")
      .update(users)
      .set({ isAdmin })
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .returning();
    if (!row) throw notFound("No such user");
    return c.json({ user: userView(row) }, 200);
  });
}

/** Apply admin access checks before registering app and user management. */

export function registerAdmin(api: OpenAPIHono<AppEnv>): void {
  api.use("/api/apps", requireAdmin);
  api.use("/api/apps/*", requireAdmin);
  api.use("/api/users", requireAdmin);
  api.use("/api/users/*", requireAdmin);

  registerApps(api);
  registerUsers(api);
}
