import type { Site, Workspace } from "../../db/schema";

/** Workspace setting with the page's own override. */
export const commentVisibilityFor = (site: Site, ws: Workspace | null): "all" | "own" =>
  site.commentVisibility ?? ws?.commentVisibility ?? "all";
