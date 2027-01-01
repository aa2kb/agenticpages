import type { Route } from "./router";
/** Scope public objects to the route's workspace, drive and site. */
export const prefixOf = (r: Route): string => [r.workspaceId, r.driveId, r.siteId, ""].join("/");
