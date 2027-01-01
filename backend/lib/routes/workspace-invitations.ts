import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, isNull, count, eq } from "drizzle-orm";

import { users, workspaceMembers } from "../../db/schema";
import type { Workspace } from "../../db/schema";
import { listMembers, inviteMembers } from "../contracts/workspace-members";
import type { Db } from "../helpers/db";
import { conflict } from "../helpers/errors";
import { newId } from "../helpers/ids";
import { logFailure } from "../helpers/log-failure";
import { requireRow } from "../helpers/require-row";
import { pageOf } from "../helpers/schemas";
import { sendEmail } from "../services/email";
import { emailDomain } from "../services/permissions";
import {
  visibleMember,
  logActivity,
  memberView,
  membersOf,
  requireWsAdmin,
  resolveWorkspace,
} from "../services/workspaces";
import type { AppEnv, Bindings } from "../types";

const MEMBER_LIMIT = 500;
async function sendInvite(
  env: Bindings,
  db: Parameters<typeof sendEmail>[1],
  { to, wsName, from }: { to: string; wsName: string; from: string },
): Promise<void> {
  try {
    await sendEmail(env, db, {
      to,
      subject: `${from} invited you to ${wsName} on AgenticPages`,
      text: `${from} invited you to the ${wsName} workspace on AgenticPages, where your team shares pages made with AI.\n\nSign in with this email address to join: ${env.APP_URL}\n\nIf you weren't expecting this, ignore this email.`,
    });
  } catch (error) {
    // The invitation stands without the email (quota or delivery problems); the person joins when they sign in.
    logFailure("workspace_invite.send")(error);
  }
}

async function checkMemberLimit(db: Db, ws: Workspace, requested: number): Promise<void> {
  const [{ n: totalCount } = { n: 0 }] = await db
    .select({ n: count() })
    .from(workspaceMembers)
    .where(and(visibleMember, eq(workspaceMembers.workspaceId, ws.id)));
  if (totalCount + requested > MEMBER_LIMIT) {
    throw conflict("A workspace can have up to 500 members and invitations", "too_many_members");
  }
}
async function skipReason(db: Db, ws: Workspace, email: string): Promise<string | null> {
  if (!ws.clientAccess && !(ws.domainVerifiedAt && emailDomain(email) === ws.domain)) {
    return ws.domainVerifiedAt
      ? `Only @${ws.domain} addresses while client access is off`
      : "Verify a domain first, or turn on client access";
  }
  const [existing] = await db
    .select()
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, ws.id), eq(workspaceMembers.email, email)))
    .limit(1);
  if (!existing) return null;
  return existing.status === "active" ? "Already a member" : "Already invited";
}

function registerListMembers(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listMembers, async (c) => {
    const access = await resolveWorkspace(c, c.req.valid("param").ws);
    const rows = await membersOf(c.get("db"), access.workspace.id);
    const { items, page } = pageOf(rows, c.req.valid("query"));
    return c.json({ members: items.map((r) => memberView(r.member, r.user)), page }, 200);
  });
}

function registerInviteMembers(api: OpenAPIHono<AppEnv>): void {
  api.openapi(inviteMembers, async (c) => {
    const access = await requireWsAdmin(c, c.req.valid("param").ws);
    const { emails, role } = c.req.valid("json");
    const db = c.get("db");
    const user = c.get("user");
    const ws = access.workspace;
    await checkMemberLimit(db, ws, emails.length);
    const out = [];
    const skipped: { email: string; reason: string }[] = [];
    for (const email of new Set(emails)) {
      const reason = await skipReason(db, ws, email);
      if (reason) {
        skipped.push({ email, reason });
        continue;
      }
      const [account] = await db
        .select()
        .from(users)
        .where(and(eq(users.email, email), isNull(users.deletedAt)))
        .limit(1);
      // People who already have an account join at once; others when they first sign in.
      const [memberRowResult] = await db
        .insert(workspaceMembers)
        .values({
          id: newId("wm"),
          workspaceId: ws.id,
          email,
          role,
          status: account ? "active" : "invited",
          userId: account?.id ?? null,
          invitedBy: user.email,
          joinedAt: account ? new Date() : null,
        })
        .returning();
      const memberRow = requireRow(memberRowResult);
      out.push(memberView(memberRow, account));
      await sendInvite(c.env, db, { to: email, wsName: ws.name, from: user.email });
      await logActivity(db, ws.id, {
        actorEmail: user.email,
        action: `invited ${email} as ${role}`,
        targetType: "member",
        targetId: memberRow.id,
        targetName: email,
      });
    }
    return c.json({ members: out, skipped }, 201);
  });
}

/** Invite workspace members and explain addresses skipped during the request. */
export function registerWorkspaceInvitations(api: OpenAPIHono<AppEnv>): void {
  registerListMembers(api);
  registerInviteMembers(api);
}
