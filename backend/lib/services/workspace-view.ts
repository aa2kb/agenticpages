/** Workspaces, members and the activity feed (docs/features/team-workspaces.md). */
import type { z } from "@hono/zod-openapi";

import type { Workspace } from "../../db/schema";
import { domainRecord } from "./domain-record";
import type { WsRole } from "./permissions";
import type { WorkspaceSchema } from "./workspaces";
/** Serialize workspace settings and the caller's membership. */

export function workspaceView(
  ws: Workspace,
  role: WsRole,
  { current, memberCount }: { current: boolean; memberCount?: number },
): z.infer<typeof WorkspaceSchema> {
  const admin = role === "owner" || role === "admin";
  return {
    id: ws.id,
    name: ws.name,
    workspaceSubdomain: ws.workspaceSubdomain,
    subdomainChangeAllowedAt: ws.subdomainChangeAllowedAt?.toISOString() ?? null,
    personal: ws.personal,
    role,
    current,
    ...(memberCount === undefined ? {} : { memberCount }),
    domain: ws.domain,
    domainVerified: Boolean(ws.domainVerifiedAt),
    domainRecord: admin && !ws.domainVerifiedAt ? domainRecord(ws) : null,
    settings: {
      allowJoin: ws.allowJoin,
      domainSharing: ws.domainSharing,
      clientAccess: ws.clientAccess,
      detailedAnalytics: ws.detailedAnalytics,
      analyticsEnabled: ws.analyticsEnabled,
      commentsEnabled: ws.commentsEnabled,
      commentVisibility: ws.commentVisibility,
      headerLogo: ws.headerLogo,
      headerBackground: ws.headerBackground,
      headerText: ws.headerText,
      headerAccent: ws.headerAccent,
      headerShowName: ws.headerShowName,
      headerLabel: ws.headerLabel,
      headerNotice: ws.headerNotice,
    },
    createdAt: ws.createdAt.toISOString(),
  };
}
