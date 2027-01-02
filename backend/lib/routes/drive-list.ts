import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, or, sql } from "drizzle-orm";

import { folderMembers, folders, users } from "../../db/schema";
import type { Folder, User } from "../../db/schema";
import { listDrives, join } from "../contracts/drives";
import type { listDrivesResponse200 } from "../contracts/drives";
import { rows as selectRows } from "../helpers/db";
import type { Db } from "../helpers/db";
import type { z } from "../helpers/openapi";
import { requireRow } from "../helpers/require-row";
import { pageOf } from "../helpers/schemas";
import { joinDrive } from "../services/drives";
import type { PageRole } from "../services/permissions";
import { logActivity, resolveWorkspace } from "../services/workspaces";
import type { WsAccess } from "../services/workspaces";
import type { AppEnv } from "../types";
import { folderAccess } from "./folder-access";
import { folderFlags } from "./folder-flags";
import { folderReader } from "./folder-reader";
import { person } from "./person";
import type { Account } from "./person";

type Drive = z.infer<typeof listDrivesResponse200>["drives"][number];
type DriveRow = { drive: Folder; grant: string | null; owner: Account | null };
function grantRole(grant: string | null): PageRole {
  if (grant === "editor") return "edit";
  return grant === "viewer" ? "view" : "none";
}
function driveName(folderRow: Folder, owner: DriveRow["owner"], userId: string): string {
  if (!folderRow.personal || folderRow.ownerId === userId) return folderRow.name;
  const email = owner?.email;
  const label = email === undefined || email.length === 0 ? folderRow.ownerId : email;
  return `${label} · ${folderRow.name}`;
}
function driveItems(rows: DriveRow[], user: User, ws: WsAccess): Drive[] {
  const userId = user.id;
  const caller = { who: user, wsRole: ws.role };
  return rows
    .flatMap(({ drive: folderRow, grant, owner }) => {
      const role = folderAccess(folderRow, { userId, admin: ws.admin }, grantRole(grant));
      if (role === "none" && (folderRow.personal || !folderRow.id.startsWith("dr_"))) return [];
      const primary = folderRow.personal && folderRow.ownerId === userId;
      // The list label identifies the owner even on older clients. The stored name stays fixed.

      const name = driveName(folderRow, owner, userId);
      const reader = folderReader(caller, role);
      const ownerView =
        role === "none" ? undefined : person(reader, owner ?? undefined, folderRow.ownerId);
      const members = ownerView ? [ownerView] : [];
      return [
        {
          id: folderRow.id,
          name,
          primary,
          role,
          ...folderFlags(folderRow, role),
          ...(ownerView ? { owner: ownerView } : {}),
          members,
          memberCount: members.length,
        },
      ];
    })
    .toSorted(
      (left, right) =>
        Number(right.primary) - Number(left.primary) ||
        left.name.localeCompare(right.name) ||
        left.id.localeCompare(right.id),
    );
}
async function includeMembers(
  db: Db,
  { ws, user }: { ws: WsAccess; user: User },
  items: Drive[],
): Promise<void> {
  const caller = { who: user, wsRole: ws.role };
  // One bounded lookup for this page. Never expose people on a drive a member has not joined.
  const shared = new Map(
    items.filter((d) => !d.personal && d.role !== "none").map((d) => [d.id, d]),
  );
  if (shared.size > 0) {
    const ids = JSON.stringify([...shared.keys()]);
    const people = await selectRows<Account & { driveId: string; total: number }>(
      db,
      sql`
        WITH ranked AS (
          SELECT fm.folder_id AS "driveId", u.id, u.email, u.first_name AS "firstName", u.last_name AS "lastName",
            u.profile_image_url AS "profileImageUrl", count(*) OVER (PARTITION BY fm.folder_id) AS total,
            row_number() OVER (PARTITION BY fm.folder_id ORDER BY fm.created_at, fm.user_id) AS position
          FROM folder_members fm
          JOIN folders d ON d.id = fm.folder_id AND d.workspace_id = ${ws.workspace.id} AND d.personal = 0
          JOIN users u ON u.id = fm.user_id AND u.deleted_at IS NULL AND u.id <> d.owner_id
          WHERE fm.folder_id IN (SELECT value FROM jsonb_array_elements_text(${ids}))
            AND EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id = d.workspace_id
              AND wm.user_id = fm.user_id AND wm.status = 'active')
        )
        SELECT * FROM ranked WHERE position <= 4 ORDER BY "driveId", position`,
    );
    for (const member of people) {
      const drive = requireRow(shared.get(member.driveId));
      drive.memberCount = 1 + member.total;
      drive.members.push(person(folderReader(caller, drive.role), member, member.id));
    }
  }
}
function registerDriveList(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listDrives, async (c) => {
    const ws = await resolveWorkspace(c, c.req.valid("param").ws);
    const db = c.get("db");
    const user = c.get("user");
    const userId = user.id;
    // Drives have no parent, so one direct grant lookup covers all inherited roles.
    const rows = await db
      .select({
        drive: folders,
        grant: folderMembers.role,
        owner: {
          id: users.id,
          email: users.email,
          firstName: users.firstName,
          lastName: users.lastName,
          profileImageUrl: users.profileImageUrl,
        },
      })
      .from(folders)
      .leftJoin(
        folderMembers,
        and(eq(folderMembers.folderId, folders.id), eq(folderMembers.userId, userId)),
      )
      .leftJoin(users, eq(users.id, folders.ownerId))
      .where(
        and(
          eq(folders.workspaceId, ws.workspace.id),
          eq(folders.kind, "drive"),
          ws.admin ? undefined : or(eq(folders.personal, false), eq(folders.ownerId, userId)),
        ),
      );
    const drives = driveItems(rows, user, ws);
    const { items, page } = pageOf(drives, c.req.valid("query"));
    await includeMembers(db, { ws, user }, items);
    return c.json({ drives: items, page }, 200);
  });
}

/** Register workspace drives and joining a drive. */
export function registerDrives(api: OpenAPIHono<AppEnv>): void {
  registerDriveList(api);
  api.openapi(join, async (c) => {
    const { ws, id } = c.req.valid("param");
    const access = await resolveWorkspace(c, ws);
    const user = c.get("user");
    if (await joinDrive(c.get("db"), access.workspace, { user, id })) {
      await logActivity(c.get("db"), access.workspace.id, {
        actorEmail: user.email,
        action: "joined a drive",
        targetType: "drive",
        targetId: id,
      });
    }
    return c.json({ ok: true as const }, 200);
  });
}
