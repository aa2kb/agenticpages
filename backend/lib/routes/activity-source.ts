import type { WsAccess } from "../services/workspaces";

/** Choose the available activity source for the current workspace role. */

export function activitySource(ws: WsAccess): "off" | "measured" | "viewer" {
  if (!ws.workspace.analyticsEnabled) return "off";
  return ws.admin && ws.workspace.detailedAnalytics ? "measured" : "viewer";
}
