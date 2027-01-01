/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */
import { z } from "@hono/zod-openapi";

import { headerColor, headerLogo } from "../helpers/branding";
import { idParam } from "../helpers/openapi";

export const wsParam = z.object({
  ws: idParam("ws", "current").openapi({ description: "Workspace id (ws_...) or `current`." }),
});

export const WorkspaceSchema = z
  .object({
    id: z.string().openapi({ example: "ws_a1b2c3d4e5f6g7h8" }),
    name: z.string().openapi({ example: "Acme" }),
    workspaceSubdomain: z.string().nullable(),
    subdomainChangeAllowedAt: z.iso.datetime().nullable(),
    personal: z.boolean(),
    role: z.enum(["owner", "admin", "member"]).openapi({ description: "Your role here." }),
    current: z.boolean(),
    memberCount: z.number().int().optional(),
    domain: z.string().nullable(),
    domainVerified: z.boolean(),
    domainRecord: z
      .object({ type: z.literal("TXT"), name: z.string(), value: z.string() })
      .nullable()
      .openapi({
        description: "The DNS record that proves the domain (only for owners and admins).",
      }),
    settings: z.object({
      allowJoin: z.boolean().openapi({
        description: "People with a verified work email can join without an invitation.",
      }),
      domainSharing: z.boolean().openapi({
        description: "Pages can be shared with everyone who has an email at the domain.",
      }),
      clientAccess: z.boolean().openapi({
        description:
          "People outside the workspace can be invited, and pages can be public or email-gated.",
      }),
      detailedAnalytics: z.boolean(),
      analyticsEnabled: z.boolean(),
      commentsEnabled: z.boolean(),
      commentVisibility: z.enum(["all", "own"]).openapi({
        description:
          "all: everyone who can comment sees every comment. own: people see their own comments and the owner's.",
      }),
      headerLogo,
      headerBackground: headerColor,
      headerText: headerColor,
      headerAccent: headerColor,
      headerShowName: z.boolean(),
      headerLabel: z
        .string()
        .nullable()
        .openapi({ description: "Company name in the viewer header (34 characters)." }),
      headerNotice: z
        .string()
        .nullable()
        .openapi({ description: "Short notice in the viewer header (32 characters)." }),
    }),
    createdAt: z.iso.datetime(),
  })
  .openapi("Workspace");

export const MemberSchema = z
  .object({
    id: z.string().openapi({ example: "wm_a1b2c3d4e5f6g7h8" }),
    email: z.string(),
    userId: z.string().nullable(),
    name: z.string().nullable(),
    imageUrl: z.string().nullable(),
    role: z.enum(["owner", "admin", "member"]),
    status: z.enum(["invited", "active"]),
    invitedBy: z.string().nullable(),
    joinedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi("Member");

export { acceptInvitations } from "./accept-invitations";
export { displayName } from "./display-name";
export { domainRecord } from "./domain-record";
export { logActivity } from "./log-activity";
export { memberView } from "./member-view";
export { membersOf, visibleMember } from "./members-of";
export { onSignIn } from "./on-sign-in";
export { ensurePersonalWorkspace } from "./personal-workspace";
export { requireWsAdmin } from "./require-ws-admin";
export { resolveWorkspace, type WsAccess } from "./resolve-workspace";
export { workspaceView } from "./workspace-view";
