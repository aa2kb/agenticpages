import { details, when } from "../output";
import type { Result } from "../replies/check";
import type { teamReplies } from "../replies/team";
import type { Ctx } from "../types";

type Workspace = Result<typeof teamReplies.workspaceDetail>["workspace"];
const yesNo = (enabled: boolean): string => (enabled ? "on" : "off");
function headerDetails(workspace: Workspace): [string, string][] {
  return [
    [
      "header",
      [
        workspace.settings.headerShowName ? "page name" : "",
        workspace.settings.headerLabel ?? "",
        workspace.settings.headerNotice ?? "",
      ]
        .filter(Boolean)
        .join(" | ") || "-",
    ],
    ["header logo", workspace.settings.headerLogo ? "custom" : "default"],
    ["background", workspace.settings.headerBackground ?? "default"],
    ["text", workspace.settings.headerText ?? "default"],
    ["accent", workspace.settings.headerAccent ?? "default"],
  ];
}
function domainLabel({ domain, domainVerified }: Workspace): string {
  if (!domain) return "-";
  return `${domain} (${domainVerified ? "verified" : "not verified"})`;
}
/** Render workspace settings and any outstanding DNS challenge. */
export const wsBlock = (workspace: Workspace, ctx: Ctx): string => {
  const lines = [
    details(
      [
        ["id", workspace.id],
        ["name", workspace.name + (workspace.personal ? " (personal)" : "")],
        ["your role", workspace.role],
        ["current", workspace.current ? "yes" : "no"],
        ["workspace subdomain", workspace.workspaceSubdomain ?? "-"],
        ["next rename", workspace.subdomainChangeAllowedAt ?? "now"],
        ["members", workspace.memberCount ?? "-"],
        ["domain", domainLabel(workspace)],
        ["join with work email", yesNo(workspace.settings.allowJoin)],
        ["share with the domain", yesNo(workspace.settings.domainSharing)],
        ["client access", yesNo(workspace.settings.clientAccess)],
        ["analytics", yesNo(workspace.settings.analyticsEnabled)],
        ["detailed analytics", yesNo(workspace.settings.detailedAnalytics)],
        [
          "comments",
          workspace.settings.commentsEnabled
            ? `on (${workspace.settings.commentVisibility})`
            : "off",
        ],
        ...headerDetails(workspace),
        ["created", when(workspace.createdAt)],
      ],
      ctx.out.style,
    ),
  ];
  if (workspace.domainRecord && !workspace.domainVerified) {
    lines.push(
      `${ctx.out.style.dim("Add this DNS record, then run `agenticpages workspaces domain verify`:")}\n  ${workspace.domainRecord.type} ${workspace.domainRecord.name} -> ${workspace.domainRecord.value}`,
    );
  }
  return lines.join("\n");
};
