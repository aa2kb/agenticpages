import { activityCommands } from "./commands/activity";
import { commentsCommands } from "./commands/comments";
import { dashboardCommands } from "./commands/dashboard";
import { devicesCommands } from "./commands/devices";
import { drivesCommands } from "./commands/drives";
import { folderMembersCommands } from "./commands/folder-members";
import { foldersCommands } from "./commands/folders";
import { membersCommands } from "./commands/members";
import { pageMetricsCommands } from "./commands/page-metrics";
import { pagesCommands } from "./commands/pages";
import { reportsCommands } from "./commands/reports";
import { siteStatisticsCommands } from "./commands/site-statistics";
import { starsCommands } from "./commands/stars";
import { trafficCommands } from "./commands/traffic";
import { visitorTimelineCommands } from "./commands/visitor-timeline";
import { visitorsCommands } from "./commands/visitors";
import { workspaceAnalyticsCommands } from "./commands/workspace-analytics";
import { workspaceMembershipCommands } from "./commands/workspace-membership";
import { workspaceUpdateCommands } from "./commands/workspace-update";
/**
 * Commands for team workspaces: workspaces, members, the pages directory, folders and drives, stars,
 * comments, visitors and workspace analytics. Part of the command table in commands.ts.
 * See docs/features/team-workspaces.md.
 */
import { workspacesCommands } from "./commands/workspaces";
import type { Command } from "./types";

export const TEAM_COMMANDS: Command[] = [
  ...workspacesCommands,
  ...workspaceUpdateCommands,
  ...workspaceMembershipCommands,
  ...membersCommands,
  ...activityCommands,
  ...pageMetricsCommands,
  ...pagesCommands,
  ...dashboardCommands,
  ...drivesCommands,
  ...foldersCommands,
  ...folderMembersCommands,
  ...starsCommands,
  ...commentsCommands,
  ...visitorsCommands,
  ...visitorTimelineCommands,
  ...devicesCommands,
  ...trafficCommands,
  ...reportsCommands,
  ...workspaceAnalyticsCommands,
  ...siteStatisticsCommands,
];
