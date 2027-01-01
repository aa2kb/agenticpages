import { check } from "./check";

const isWorkspace = check.object({
  workspaceSubdomain: check.optional(check.nullable(check.text)),
  subdomainChangeAllowedAt: check.optional(check.nullable(check.text)),
  id: check.text,
  name: check.text,
  personal: check.boolean,
  role: check.text,
  current: check.boolean,
  memberCount: check.optional(check.number),
  domain: check.nullable(check.text),
  domainVerified: check.boolean,
  domainRecord: check.nullable(
    check.object({ type: check.text, name: check.text, value: check.text }),
  ),
  settings: check.object({
    detailedAnalytics: check.boolean,
    allowJoin: check.boolean,
    domainSharing: check.boolean,
    clientAccess: check.boolean,
    analyticsEnabled: check.boolean,
    commentsEnabled: check.boolean,
    commentVisibility: check.text,
    headerLogo: check.nullable(check.text),
    headerBackground: check.nullable(check.text),
    headerText: check.nullable(check.text),
    headerAccent: check.nullable(check.text),
    headerShowName: check.boolean,
    headerLabel: check.nullable(check.text),
    headerNotice: check.nullable(check.text),
  }),
  createdAt: check.text,
});
const isMember = check.object({
  id: check.text,
  email: check.text,
  name: check.nullable(check.text),
  role: check.text,
  status: check.text,
  joinedAt: check.nullable(check.text),
  createdAt: check.text,
});
/** Fields used by team commands. Additional fields pass through unchanged. */
export const teamReplies = {
  devices: check.object({
    source: check.text,
    days: check.number,
    enabled: check.boolean,
    items: check.list(
      check.object({
        device: check.text,
        views: check.number,
        clicks: check.nullable(check.number),
        sessions: check.nullable(check.number),
      }),
    ),
  }),
  workspacesList: check.object({ workspaces: check.list(isWorkspace) }),
  workspacesJoinable: check.object({
    workspaces: check.list(
      check.object({
        id: check.text,
        name: check.text,
        domain: check.nullable(check.text),
        memberCount: check.optional(check.number),
      }),
    ),
  }),
  workspaceDetail: check.object({ workspace: isWorkspace }),
  acknowledgement: check.record,
  membersList: check.object({ members: check.list(isMember) }),
  membersInvite: check.object({
    members: check.list(isMember),
    skipped: check.list(check.object({ email: check.text, reason: check.text })),
  }),
  membersRole: check.object({ member: isMember }),
  activityList: check.object({
    activity: check.list(
      check.object({
        actorEmail: check.text,
        action: check.text,
        targetName: check.nullable(check.text),
        createdAt: check.text,
      }),
    ),
  }),
} as const;
