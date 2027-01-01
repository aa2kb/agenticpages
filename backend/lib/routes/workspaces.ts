import type { OpenAPIHono } from "@hono/zod-openapi";

import type { AppEnv } from "../types";
import { registerWorkspaceActivity } from "./workspace-activity";
import { registerWorkspaceDomains } from "./workspace-domains";
import { registerWorkspaceInvitations } from "./workspace-invitations";
import { registerWorkspaceLists } from "./workspace-lists";
import { registerWorkspaceMemberChanges } from "./workspace-member-changes";
import { registerWorkspaceMembership } from "./workspace-membership";
import { registerWorkspaceSelection } from "./workspace-selection";
import { registerWorkspaceSettings } from "./workspace-settings";

export { lookupTxt } from "./lookup-txt";
/** Register workspace settings, membership and domain routes. */
export function registerWorkspaces(api: OpenAPIHono<AppEnv>): void {
  registerWorkspaceLists(api);
  registerWorkspaceSettings(api);
  registerWorkspaceSelection(api);
  registerWorkspaceMembership(api);
  registerWorkspaceDomains(api);
  registerWorkspaceInvitations(api);
  registerWorkspaceMemberChanges(api);
  registerWorkspaceActivity(api);
}
