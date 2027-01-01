import type { OpenAPIHono } from "@hono/zod-openapi";
/**
 * Workspaces: teams, members, invitations, the work domain and the activity feed (docs/features/team-workspaces.md).
 * Paths take a workspace id or `current` (the one the console shows, set with `switchWorkspace`).
 */
import { and, isNull, count, desc, eq, inArray, lt, ne, sql } from "drizzle-orm";

import { activity, sites, users, workspaceMembers, workspaces } from "../../db/schema";
import { headerColor, headerLogo } from "../helpers/branding";
import { badRequest, conflict, forbidden, notFound } from "../helpers/errors";
import { newId, randomId } from "../helpers/ids";
import { logFailure } from "../helpers/log-failure";
import { ErrorBody, defineOp, idParam, jsonBody, jsonResponse, z } from "../helpers/openapi";
import { paused } from "../helpers/read-only";
import {
  OkSchema,
  OptionalPageQuery,
  PageMetaSchema,
  PageQuery,
  pageMeta,
  pageOf,
} from "../helpers/schemas";
import { sendEmail } from "../services/email";
import { emailDomain } from "../services/permissions";
import { updateAddress } from "../services/subdomains";
import {
  visibleMember,
  MemberSchema,
  WorkspaceSchema,
  ensurePersonalWorkspace,
  logActivity,
  memberView,
  membersOf,
  requireWsAdmin,
  resolveWorkspace,
  workspaceView,
  wsParam,
} from "../services/workspaces";
import type { AppEnv, Bindings } from "../types";

const Settings = z.object({
  workspaceSubdomain: z.string().trim().toLowerCase().max(63).optional().openapi({
    description:
      "Workspace address label, unique across the platform. Once every 24 hours. Changes every page link. Does not affect email verification.",
  }),
  confirmSubdomain: z
    .string()
    .trim()
    .toLowerCase()
    .max(63)
    .optional()
    .openapi({ description: "Repeat the new label after confirming the change and 24-hour wait." }),
  headerLogo: headerLogo.optional(),
  headerBackground: headerColor.optional(),
  headerText: headerColor.optional(),
  headerAccent: headerColor.optional(),
  name: z.string().trim().min(1).max(60).optional(),
  allowJoin: z.boolean().optional(),
  domainSharing: z.boolean().optional(),
  clientAccess: z.boolean().optional(),
  detailedAnalytics: z.boolean().optional(),
  analyticsEnabled: z.boolean().optional(),
  commentsEnabled: z.boolean().optional(),
  commentVisibility: z.enum(["all", "own"]).optional(),
  headerShowName: z.boolean().optional(),
  headerLabel: z.string().trim().max(34).nullable().optional(),
  headerNotice: z.string().trim().max(32).nullable().optional(),
});

const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** Domains anyone can sign up with; a workspace can't claim them. */
const PUBLIC_MAIL: ReadonlySet<string> = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "yahoo.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "gmx.com",
  "yandex.com",
  "mail.com",
]);

const ActivitySchema = z
  .object({
    id: z.string(),
    actorEmail: z.string(),
    action: z.string(),
    targetType: z.string().nullable(),
    targetId: z.string().nullable(),
    targetName: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("Activity");

const wsOut = z.object({ workspace: WorkspaceSchema });

const listWorkspaces = defineOp({
  method: "get",
  path: "/api/workspaces",
  operationId: "listWorkspaces",
  summary: "List your workspaces",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces list",
  cliExample: "agenticpages workspaces list",
  responses: { 200: jsonResponse(z.object({ workspaces: z.array(WorkspaceSchema) })) },
});
const joinable = defineOp({
  method: "get",
  path: "/api/workspaces/joinable",
  operationId: "listJoinableWorkspaces",
  summary: "Workspaces you can join with your work email",
  description:
    "Workspaces with a verified domain that matches your email and that let colleagues join.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces joinable",
  responses: {
    200: jsonResponse(
      z.object({
        workspaces: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            domain: z.string(),
            memberCount: z.number().int(),
          }),
        ),
      }),
    ),
  },
});
const createWorkspace = defineOp({
  method: "post",
  path: "/api/workspaces",
  operationId: "createWorkspace",
  summary: "Create a team workspace",
  description: "You become its owner, and it becomes your current workspace.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces create",
  cliExample: 'agenticpages workspaces create "Acme"',
  request: {
    body: jsonBody(
      z.object({ name: z.string().trim().min(1).max(60).openapi({ example: "Acme" }) }),
    ),
  },
  responses: { 201: jsonResponse(wsOut, "Created") },
});
const getWorkspace = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}",
  operationId: "getWorkspace",
  summary: "Get a workspace and its settings",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces get",
  cliExample: "agenticpages workspaces get current",
  request: { params: wsParam },
  responses: { 200: jsonResponse(wsOut) },
});
const updateWorkspace = defineOp({
  method: "patch",
  path: "/api/workspaces/{ws}",
  operationId: "updateWorkspace",
  summary: "Change workspace settings",
  description: "Owners and admins only.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces update",
  cliExample: 'agenticpages workspaces update --header-label "Acme" --comment-visibility own',
  request: { params: wsParam, body: jsonBody(Settings) },
  responses: { 200: jsonResponse(wsOut), 409: jsonResponse(ErrorBody, "Name taken") },
});
const deleteWorkspace = defineOp({
  method: "delete",
  path: "/api/workspaces/{ws}",
  operationId: "deleteWorkspace",
  summary: "Delete an empty team workspace",
  description: "Owner only. Move or delete its pages first. A personal workspace can't be deleted.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces delete",
  request: { params: wsParam },
  responses: { 200: jsonResponse(OkSchema) },
});
const switchWorkspace = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/switch",
  operationId: "switchWorkspace",
  summary: "Make a workspace your current one",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces switch",
  cliExample: "agenticpages workspaces switch ws_a1b2c3d4e5f6g7h8",
  request: { params: wsParam },
  responses: { 200: jsonResponse(wsOut) },
});
const joinWorkspace = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/join",
  operationId: "joinWorkspace",
  summary: "Join a workspace with your work email",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces join",
  request: { params: z.object({ ws: idParam("ws", "ws_a1b2c3d4e5f6g7h8") }) },
  responses: { 200: jsonResponse(wsOut) },
});
const leaveWorkspace = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/leave",
  operationId: "leaveWorkspace",
  summary: "Leave a workspace",
  description: "Your pages stay in the workspace. The owner can't leave.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces leave",
  request: { params: wsParam },
  responses: { 200: jsonResponse(OkSchema) },
});
const setDomain = defineOp({
  method: "put",
  path: "/api/workspaces/{ws}/domain",
  operationId: "setWorkspaceDomain",
  summary: "Set the workspace's work domain",
  description: "Returns the DNS TXT record to add. Then call verify. Owners and admins only.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces domain set",
  cliExample: "agenticpages workspaces domain set acme.com",
  request: {
    params: wsParam,
    body: jsonBody(
      z.object({
        domain: z.string().trim().toLowerCase().max(253).openapi({ example: "acme.com" }),
      }),
    ),
  },
  responses: { 200: jsonResponse(wsOut) },
});
const verifyDomain = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/domain/verify",
  operationId: "verifyWorkspaceDomain",
  summary: "Check the domain's DNS record",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces domain verify",
  request: { params: wsParam },
  responses: {
    200: jsonResponse(
      z.object({ workspace: WorkspaceSchema, verified: z.boolean(), message: z.string() }),
    ),
  },
});
const removeDomain = defineOp({
  method: "delete",
  path: "/api/workspaces/{ws}/domain",
  operationId: "removeWorkspaceDomain",
  summary: "Remove the work domain",
  description: "Domain sharing and joining stop working.",
  tags: ["Workspaces"],
  access: "user",
  cli: "workspaces domain remove",
  request: { params: wsParam },
  responses: { 200: jsonResponse(wsOut) },
});

const listMembers = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/members",
  operationId: "listMembers",
  summary: "List members and invitations",
  tags: ["Members"],
  access: "user",
  cli: "members list",
  cliExample: "agenticpages members list --workspace current",
  request: { params: wsParam, query: OptionalPageQuery },
  responses: {
    200: jsonResponse(z.object({ members: z.array(MemberSchema), page: PageMetaSchema })),
  },
});
const inviteMembers = defineOp({
  method: "post",
  path: "/api/workspaces/{ws}/members",
  operationId: "inviteMembers",
  summary: "Invite people to the workspace",
  description:
    "Owners and admins only. Each person gets an email; they join when they sign in with that address. With client access off, only addresses at the verified domain can be invited.",
  tags: ["Members"],
  access: "user",
  cli: "members invite",
  cliExample: "agenticpages members invite ana@acme.com ben@acme.com --role admin",
  request: {
    params: wsParam,
    body: jsonBody(
      z.object({
        emails: z.array(z.string().trim().toLowerCase().email().max(254)).min(1).max(50),
        role: z.enum(["admin", "member"]).default("member"),
      }),
    ),
  },
  responses: {
    201: jsonResponse(
      z.object({
        members: z.array(MemberSchema),
        skipped: z.array(z.object({ email: z.string(), reason: z.string() })),
      }),
      "Invited",
    ),
  },
});
const updateMember = defineOp({
  method: "patch",
  path: "/api/workspaces/{ws}/members/{memberId}",
  operationId: "updateMember",
  summary: "Change a member's role",
  tags: ["Members"],
  access: "user",
  cli: "members role",
  cliExample: "agenticpages members role wm_a1b2c3d4e5f6g7h8 admin",
  request: {
    params: wsParam.extend({ memberId: idParam("memberId", "wm_abc123") }),
    body: jsonBody(z.object({ role: z.enum(["admin", "member"]) })),
  },
  responses: { 200: jsonResponse(z.object({ member: MemberSchema })) },
});
const removeMember = defineOp({
  method: "delete",
  path: "/api/workspaces/{ws}/members/{memberId}",
  operationId: "removeMember",
  summary: "Remove a member or cancel an invitation",
  description: "Their pages stay in the workspace.",
  tags: ["Members"],
  access: "user",
  cli: "members remove",
  request: { params: wsParam.extend({ memberId: idParam("memberId", "wm_abc123") }) },
  responses: { 200: jsonResponse(OkSchema) },
});
const listActivity = defineOp({
  method: "get",
  path: "/api/workspaces/{ws}/activity",
  operationId: "listActivity",
  summary: "The workspace's activity feed",
  description: "Owners and admins only. Newest first.",
  tags: ["Workspaces"],
  access: "user",
  cli: "activity list",
  cliExample: "agenticpages activity list --limit 50",
  request: { params: wsParam, query: PageQuery },
  responses: {
    200: jsonResponse(z.object({ activity: z.array(ActivitySchema), page: PageMetaSchema })),
  },
});

/** TXT values at a DNS name, through DNS over HTTPS. */
export async function lookupTxt(name: string): Promise<string[]> {
  const res = await fetch(
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`,
    { headers: { accept: "application/dns-json" } },
  );
  if (!res.ok) throw new Error(`DNS lookup failed (${res.status})`);
  const data = (await res.json()) as { Answer?: { type: number; data: string }[] };
  return (data.Answer ?? [])
    .filter((a) => a.type === 16)
    .map((a) => a.data.replaceAll(/^"|"$/g, "").replaceAll(/"\s*"/g, ""));
}

async function sendInvite(
  env: Bindings,
  db: Parameters<typeof sendEmail>[1],
  to: string,
  wsName: string,
  from: string,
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

export function registerWorkspaces(api: OpenAPIHono<AppEnv>): void {
  api.openapi(listWorkspaces, async (c) => {
    const db = c.get("db");
    const user = c.get("user");
    if (!paused(c.env)) await ensurePersonalWorkspace(db, user);
    const rows = await db
      .select({ workspace: workspaces, member: workspaceMembers })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(and(eq(workspaceMembers.userId, user.id), eq(workspaceMembers.status, "active")))
      .orderBy(desc(workspaces.personal), workspaces.name);
    const counts =
      rows.length > 0
        ? await db
            .select({ id: workspaceMembers.workspaceId, n: count() })
            .from(workspaceMembers)
            .where(
              and(
                visibleMember,
                inArray(
                  workspaceMembers.workspaceId,
                  rows.map((r) => r.workspace.id),
                ),
              ),
            )
            .groupBy(workspaceMembers.workspaceId)
        : [];
    const n = new Map(counts.map((r) => [r.id, r.n]));
    const current = user.currentWorkspaceId ?? rows.find((r) => r.workspace.personal)?.workspace.id;
    return c.json(
      {
        workspaces: rows.map((r) =>
          workspaceView(
            r.workspace,
            r.member.role,
            r.workspace.id === current,
            n.get(r.workspace.id) ?? 1,
          ),
        ),
      },
      200,
    );
  });

  api.openapi(joinable, async (c) => {
    const user = c.get("user");
    const domain = emailDomain(user.email);
    if (!domain || PUBLIC_MAIL.has(domain)) return c.json({ workspaces: [] }, 200);
    const db = c.get("db");
    const rows = await db
      .select()
      .from(workspaces)
      .where(and(eq(workspaces.domain, domain), eq(workspaces.allowJoin, true)));
    const out = [];
    for (const ws of rows.filter((w) => w.domainVerifiedAt)) {
      const [mine] = await db
        .select({ id: workspaceMembers.id, status: workspaceMembers.status })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, ws.id),
            eq(workspaceMembers.email, user.email.toLowerCase()),
          ),
        )
        .limit(1);
      if (mine?.status === "active") continue;
      const [{ n } = { n: 0 }] = await db
        .select({ n: count() })
        .from(workspaceMembers)
        .where(
          and(
            visibleMember,
            eq(workspaceMembers.workspaceId, ws.id),
            eq(workspaceMembers.status, "active"),
          ),
        );
      out.push({ id: ws.id, name: ws.name, domain: ws.domain!, memberCount: n });
    }
    return c.json({ workspaces: out }, 200);
  });

  api.openapi(createWorkspace, async (c) => {
    const db = c.get("db");
    const user = c.get("user");
    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(workspaces)
      .where(and(eq(workspaces.ownerId, user.id), eq(workspaces.personal, false)));
    if (n >= 20) throw conflict("You can own up to 20 team workspaces", "too_many_workspaces");
    const [ws] = await db
      .insert(workspaces)
      .values({
        id: newId("ws"),
        workspaceSubdomain: `ws-${randomId(16)}`,
        name: c.req.valid("json").name,
        ownerId: user.id,
        headerLabel: c.req.valid("json").name.slice(0, 34),
      })
      .returning();
    await db.insert(workspaceMembers).values({
      id: newId("wm"),
      workspaceId: ws!.id,
      userId: user.id,
      email: user.email.toLowerCase(),
      role: "owner",
      status: "active",
      joinedAt: new Date(),
    });
    await db.update(users).set({ currentWorkspaceId: ws!.id }).where(eq(users.id, user.id));
    await logActivity(
      db,
      ws!.id,
      user.email,
      "created the workspace",
      "workspace",
      ws!.id,
      ws!.name,
    );
    return c.json({ workspace: workspaceView(ws!, "owner", true, 1) }, 201);
  });

  api.openapi(getWorkspace, async (c) => {
    const a = await resolveWorkspace(c, c.req.valid("param").ws);
    const [{ n } = { n: 0 }] = await c
      .get("db")
      .select({ n: count() })
      .from(workspaceMembers)
      .where(and(visibleMember, eq(workspaceMembers.workspaceId, a.workspace.id)));
    return c.json(
      {
        workspace: workspaceView(
          a.workspace,
          a.role,
          a.workspace.id === c.get("user").currentWorkspaceId,
          n,
        ),
      },
      200,
    );
  });

  api.openapi(updateWorkspace, async (c) => {
    const { confirmSubdomain, ...body } = c.req.valid("json");
    if (Object.keys(body).length === 0) throw badRequest("Send at least one setting to change");
    const a = await requireWsAdmin(c, c.req.valid("param").ws);
    const db = c.get("db");
    if (confirmSubdomain !== undefined && body.workspaceSubdomain === undefined) {
      throw badRequest("Include workspaceSubdomain when confirming");
    }
    const ws = await updateAddress(db, c.env, a.workspace, body, confirmSubdomain);
    // Access rules changed: everyone viewing the workspace's pages on their own host signs in again.
    if (body.clientAccess !== undefined || body.domainSharing !== undefined) {
      await db
        .update(sites)
        .set({ viewerEpoch: sql`${sites.viewerEpoch} + 1` })
        .where(eq(sites.workspaceId, ws.id));
    }
    await logActivity(
      db,
      ws.id,
      c.get("user").email,
      `changed settings (${Object.keys(body).join(", ")})`,
      "workspace",
      ws.id,
      ws.name,
    );
    return c.json(
      { workspace: workspaceView(ws, a.role, ws.id === c.get("user").currentWorkspaceId) },
      200,
    );
  });

  api.openapi(deleteWorkspace, async (c) => {
    const a = await resolveWorkspace(c, c.req.valid("param").ws);
    if (a.role !== "owner") throw forbidden("Only the owner can delete a workspace");
    if (a.workspace.personal) {
      throw badRequest("Your personal workspace can't be deleted", "personal_workspace");
    }
    const db = c.get("db");
    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(sites)
      .where(and(eq(sites.workspaceId, a.workspace.id), eq(sites.status, "active")));
    if (n > 0) {
      throw conflict(
        `The workspace still has ${n} page${n === 1 ? "" : "s"}. Delete them first.`,
        "workspace_not_empty",
      );
    }
    await db.delete(workspaces).where(eq(workspaces.id, a.workspace.id));
    const user = c.get("user");
    if (user.currentWorkspaceId === a.workspace.id) {
      await db
        .update(users)
        .set({ currentWorkspaceId: (await ensurePersonalWorkspace(db, user)).id })
        .where(eq(users.id, user.id));
    }
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(switchWorkspace, async (c) => {
    const a = await resolveWorkspace(c, c.req.valid("param").ws);
    await c
      .get("db")
      .update(users)
      .set({ currentWorkspaceId: a.workspace.id })
      .where(eq(users.id, c.get("user").id));
    return c.json({ workspace: workspaceView(a.workspace, a.role, true) }, 200);
  });

  api.openapi(joinWorkspace, async (c) => {
    const db = c.get("db");
    const user = c.get("user");
    const [ws] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, c.req.valid("param").ws))
      .limit(1);
    const domain = emailDomain(user.email);
    if (!ws || !ws.allowJoin || !ws.domainVerifiedAt || !domain || ws.domain !== domain) {
      throw notFound("No such workspace to join");
    }
    const email = user.email.toLowerCase();
    const [existing] = await db
      .select()
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, ws.id), eq(workspaceMembers.email, email)))
      .limit(1);
    if (existing?.userId && existing.userId !== user.id) {
      throw conflict("Ask a workspace admin for a new invitation", "membership_changed");
    }
    if (existing) {
      await db
        .update(workspaceMembers)
        .set({ userId: user.id, status: "active", joinedAt: existing.joinedAt ?? new Date() })
        .where(eq(workspaceMembers.id, existing.id));
    } else {
      await db.insert(workspaceMembers).values({
        id: newId("wm"),
        workspaceId: ws.id,
        userId: user.id,
        email,
        role: "member",
        status: "active",
        joinedAt: new Date(),
      });
    }
    await db.update(users).set({ currentWorkspaceId: ws.id }).where(eq(users.id, user.id));
    await logActivity(
      db,
      ws.id,
      user.email,
      "joined with their work email",
      "member",
      user.id,
      user.email,
    );
    return c.json({ workspace: workspaceView(ws, existing?.role ?? "member", true) }, 200);
  });

  api.openapi(leaveWorkspace, async (c) => {
    const a = await resolveWorkspace(c, c.req.valid("param").ws);
    if (a.role === "owner") {
      throw badRequest(
        "The owner can't leave. Delete the workspace instead.",
        "owner_cannot_leave",
      );
    }
    const db = c.get("db");
    const user = c.get("user");
    await db.delete(workspaceMembers).where(eq(workspaceMembers.id, a.member.id));
    if (user.currentWorkspaceId === a.workspace.id) {
      await db
        .update(users)
        .set({ currentWorkspaceId: (await ensurePersonalWorkspace(db, user)).id })
        .where(eq(users.id, user.id));
    }
    await logActivity(
      db,
      a.workspace.id,
      user.email,
      "left the workspace",
      "member",
      user.id,
      user.email,
    );
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(setDomain, async (c) => {
    const a = await requireWsAdmin(c, c.req.valid("param").ws);
    const { domain } = c.req.valid("json");
    if (!DOMAIN_RE.test(domain)) throw badRequest("Enter a domain like acme.com", "invalid_domain");
    if (PUBLIC_MAIL.has(domain)) {
      throw badRequest(
        `${domain} is a public email provider. Use your company's own domain.`,
        "public_email_domain",
      );
    }
    const db = c.get("db");
    const [taken] = await db
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(and(eq(workspaces.domain, domain), ne(workspaces.id, a.workspace.id)))
      .limit(1);
    const verifiedElsewhere = taken
      ? (
          await db
            .select({ v: workspaces.domainVerifiedAt })
            .from(workspaces)
            .where(eq(workspaces.id, taken.id))
            .limit(1)
        )[0]?.v
      : null;
    if (verifiedElsewhere) {
      throw conflict(`${domain} is already verified by another workspace`, "domain_taken");
    }
    const same = a.workspace.domain === domain;
    const [ws] = await db
      .update(workspaces)
      .set(same ? {} : { domain, domainToken: randomId(24), domainVerifiedAt: null })
      .where(eq(workspaces.id, a.workspace.id))
      .returning();
    return c.json(
      { workspace: workspaceView(ws!, a.role, ws!.id === c.get("user").currentWorkspaceId) },
      200,
    );
  });

  api.openapi(verifyDomain, async (c) => {
    const a = await requireWsAdmin(c, c.req.valid("param").ws);
    const ws0 = a.workspace;
    if (!ws0.domain || !ws0.domainToken) throw badRequest("Set a domain first", "no_domain");
    const current = c.get("user").currentWorkspaceId === ws0.id;
    if (ws0.domainVerifiedAt) {
      return c.json(
        {
          workspace: workspaceView(ws0, a.role, current),
          verified: true,
          message: `${ws0.domain} is verified.`,
        },
        200,
      );
    }
    const expected = `agenticpages-verification=${ws0.domainToken}`;
    const values = await lookupTxt(`_agenticpages.${ws0.domain}`).catch(logFailure("dns.read"));
    if (!values) {
      return c.json(
        {
          workspace: workspaceView(ws0, a.role, current),
          verified: false,
          message: "We couldn't check DNS just now. Try again in a minute.",
        },
        200,
      );
    }
    if (!values.includes(expected)) {
      return c.json(
        {
          workspace: workspaceView(ws0, a.role, current),
          verified: false,
          message: `No matching TXT record at _agenticpages.${ws0.domain} yet. DNS changes can take a few minutes.`,
        },
        200,
      );
    }
    const db = c.get("db");
    const [ws] = await db
      .update(workspaces)
      .set({ domainVerifiedAt: new Date() })
      .where(eq(workspaces.id, ws0.id))
      .returning();
    await logActivity(
      db,
      ws0.id,
      c.get("user").email,
      "verified the domain",
      "domain",
      ws0.id,
      ws0.domain,
    );
    return c.json(
      {
        workspace: workspaceView(ws!, a.role, current),
        verified: true,
        message: `${ws0.domain} is verified.`,
      },
      200,
    );
  });

  api.openapi(removeDomain, async (c) => {
    const a = await requireWsAdmin(c, c.req.valid("param").ws);
    const db = c.get("db");
    const [ws] = await db
      .update(workspaces)
      .set({ domain: null, domainToken: null, domainVerifiedAt: null, allowJoin: false })
      .where(eq(workspaces.id, a.workspace.id))
      .returning();
    await db
      .update(sites)
      .set({ viewerEpoch: sql`${sites.viewerEpoch} + 1` })
      .where(eq(sites.workspaceId, ws!.id));
    return c.json(
      { workspace: workspaceView(ws!, a.role, ws!.id === c.get("user").currentWorkspaceId) },
      200,
    );
  });

  api.openapi(listMembers, async (c) => {
    const a = await resolveWorkspace(c, c.req.valid("param").ws);
    const rows = await membersOf(c.get("db"), a.workspace.id);
    const { items, page } = pageOf(rows, c.req.valid("query"));
    return c.json({ members: items.map((r) => memberView(r.member, r.user)), page }, 200);
  });

  api.openapi(inviteMembers, async (c) => {
    const a = await requireWsAdmin(c, c.req.valid("param").ws);
    const { emails, role } = c.req.valid("json");
    const db = c.get("db");
    const user = c.get("user");
    const ws = a.workspace;
    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(workspaceMembers)
      .where(and(visibleMember, eq(workspaceMembers.workspaceId, ws.id)));
    if (n + emails.length > 500) {
      throw conflict("A workspace can have up to 500 members and invitations", "too_many_members");
    }
    const out = [];
    const skipped: { email: string; reason: string }[] = [];
    for (const email of new Set(emails)) {
      if (!ws.clientAccess && !(ws.domainVerifiedAt && emailDomain(email) === ws.domain)) {
        skipped.push({
          email,
          reason: ws.domainVerifiedAt
            ? `Only @${ws.domain} addresses while client access is off`
            : "Verify a domain first, or turn on client access",
        });
        continue;
      }
      const [existing] = await db
        .select()
        .from(workspaceMembers)
        .where(and(eq(workspaceMembers.workspaceId, ws.id), eq(workspaceMembers.email, email)))
        .limit(1);
      if (existing) {
        skipped.push({
          email,
          reason: existing.status === "active" ? "Already a member" : "Already invited",
        });
        continue;
      }
      const [u] = await db
        .select()
        .from(users)
        .where(and(eq(users.email, email), isNull(users.deletedAt)))
        .limit(1);
      // People who already have an account join at once; others when they first sign in.
      const [m] = await db
        .insert(workspaceMembers)
        .values({
          id: newId("wm"),
          workspaceId: ws.id,
          email,
          role,
          status: u ? "active" : "invited",
          userId: u?.id ?? null,
          invitedBy: user.email,
          joinedAt: u ? new Date() : null,
        })
        .returning();
      out.push(memberView(m!, u));
      await sendInvite(c.env, db, email, ws.name, user.email);
      await logActivity(
        db,
        ws.id,
        user.email,
        `invited ${email} as ${role}`,
        "member",
        m!.id,
        email,
      );
    }
    return c.json({ members: out, skipped }, 201);
  });

  api.openapi(updateMember, async (c) => {
    const { ws: ref, memberId } = c.req.valid("param");
    const a = await requireWsAdmin(c, ref);
    const db = c.get("db");
    const [m] = await db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          visibleMember,
          eq(workspaceMembers.id, memberId),
          eq(workspaceMembers.workspaceId, a.workspace.id),
        ),
      )
      .limit(1);
    if (!m) throw notFound("No such member");
    if (m.role === "owner") throw badRequest("The owner's role can't be changed", "owner_role");
    const { role } = c.req.valid("json");
    const [row] = await db
      .update(workspaceMembers)
      .set({ role })
      .where(eq(workspaceMembers.id, m.id))
      .returning();
    const [u] = m.userId
      ? await db.select().from(users).where(eq(users.id, m.userId)).limit(1)
      : [];
    await logActivity(
      db,
      a.workspace.id,
      c.get("user").email,
      `made ${m.email} ${role === "admin" ? "an admin" : "a member"}`,
      "member",
      m.id,
      m.email,
    );
    return c.json({ member: memberView(row!, u) }, 200);
  });

  api.openapi(removeMember, async (c) => {
    const { ws: ref, memberId } = c.req.valid("param");
    const a = await requireWsAdmin(c, ref);
    const db = c.get("db");
    const [m] = await db
      .select()
      .from(workspaceMembers)
      .where(
        and(
          visibleMember,
          eq(workspaceMembers.id, memberId),
          eq(workspaceMembers.workspaceId, a.workspace.id),
        ),
      )
      .limit(1);
    if (!m) throw notFound("No such member");
    if (m.role === "owner") throw badRequest("The owner can't be removed", "owner_role");
    await db.delete(workspaceMembers).where(eq(workspaceMembers.id, m.id));
    if (m.userId) {
      await db
        .update(users)
        .set({ currentWorkspaceId: null })
        .where(and(eq(users.id, m.userId), eq(users.currentWorkspaceId, a.workspace.id)));
    }
    await logActivity(
      db,
      a.workspace.id,
      c.get("user").email,
      m.status === "invited" ? `cancelled the invitation for ${m.email}` : `removed ${m.email}`,
      "member",
      m.id,
      m.email,
    );
    return c.json({ ok: true as const }, 200);
  });

  api.openapi(listActivity, async (c) => {
    const a = await requireWsAdmin(c, c.req.valid("param").ws);
    const { page, limit } = c.req.valid("query");
    const db = c.get("db");
    // Keep the feed to a year.
    if (!paused(c.env)) {
      await db
        .delete(activity)
        .where(
          and(
            eq(activity.workspaceId, a.workspace.id),
            lt(activity.createdAt, new Date(Date.now() - 365 * 86_400_000)),
          ),
        );
    }
    const userId = c.get("user").id;
    const scope = and(
      eq(activity.workspaceId, a.workspace.id),
      sql`not exists (select 1 from sites s join folders f on s.folder_id=f.id
           where s.id=${activity.targetId} and f.personal=1 and f.owner_id<>${userId})`,
      sql`not exists (select 1 from folders f where f.id=${activity.targetId} and f.personal=1 and f.owner_id<>${userId})`,
    );
    const [[total], rows] = await Promise.all([
      db.select({ n: count() }).from(activity).where(scope),
      db
        .select()
        .from(activity)
        .where(scope)
        .orderBy(desc(activity.createdAt))
        .limit(limit)
        .offset((page - 1) * limit),
    ]);
    const n = total?.n ?? 0;
    return c.json(
      {
        activity: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
        page: pageMeta(n, page, limit),
      },
      200,
    );
  });
}
