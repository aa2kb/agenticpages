import type { Workspace } from "../../db/schema";
import { z } from "../helpers/openapi";
import type { Bindings } from "../types";

export const pageMetric = z.enum([
  "visits",
  "comments",
  "clicks",
  "clicked-views",
  "daily",
  "open-comments",
  "guests",
  "owners",
]);
type Metric = z.infer<typeof pageMetric>;
type Source = "off" | "viewer" | "measured";
export const day = 86_400_000;
/** Format the UTC day for viewer activity queries. */
export const date = (at: number): string => new Date(at).toISOString().slice(0, 10);

// Caller supplies only authorized pages. Pass the batch of IDs as one JSON array.

export const DAYS = 30;
export type Options = {
  metric: Exclude<Metric, "owners">;
  ids: string[];
  editors: string[];
  source: Source;
  email: string;
};
export type Selection = Options & {
  start: number;
  end: number;
  workspace: Workspace;
  scope: string;
  db: Bindings["DB"];
};
export const inScope = "site_id IN (SELECT value FROM jsonb_array_elements_text(?))";
