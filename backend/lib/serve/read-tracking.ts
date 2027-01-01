import type { Site } from "../../db/schema";
import { createDb } from "../helpers/db";
import { logFailure } from "../helpers/log-failure";
import type { Bindings } from "../types";
import { policy } from "./measure";

type Tracking = Awaited<ReturnType<typeof policy>>;

/** What a page may record about its visitors: nothing when the settings can't be read. */
export async function readTracking(
  env: Bindings,
  site: Site,
  request: Request,
): Promise<Pick<Tracking, "detail" | "enabled">> {
  const settings = await policy(createDb(env.DB), site, request).catch(
    logFailure("analytics.read_settings"),
  );
  return settings ?? { detail: false, enabled: false };
}
