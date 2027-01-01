import { sha256Hex } from "../helpers/hash";
import { logFailure } from "../helpers/log-failure";
import type { Bindings } from "../types";

type Ctx = Pick<ExecutionContext, "waitUntil">;

/**
 * One datapoint per HTML page view in Workers Analytics Engine. No cookies and no raw IP addresses: the visitor
 * is a short hash of IP + user agent + the day + the site, so it can't be followed across days or sites.
 * Layout: index [siteId]; blobs [siteId, path, visitor, referrerHost, country]; doubles [1].
 */
export function recordHit(
  env: Pick<Bindings, "HITS" | "TOKEN_ENCRYPTION_KEY">,
  ctx: Ctx,

  { request, siteId, path }: { request: Request; siteId: string; path: string },
): void {
  if (!env.HITS) return;
  const dataset = env.HITS;
  ctx.waitUntil(
    (async () => {
      try {
        const day = new Date().toISOString().slice(0, 10);
        const ip = request.headers.get("cf-connecting-ip") ?? "";
        const ua = request.headers.get("user-agent") ?? "";

        const digest = await sha256Hex(
          `${env.TOKEN_ENCRYPTION_KEY ?? ""}|${day}|${siteId}|${ip}|${ua}`,
        );
        const visitor = digest.slice(0, 16);
        const referer = request.headers.get("referer") ?? "";
        const referrer = URL.canParse(referer) ? new URL(referer).hostname : "";

        const country = typeof request.cf?.country === "string" ? request.cf.country : "";
        dataset.writeDataPoint({
          indexes: [siteId],
          blobs: [siteId, path.slice(0, 200), visitor, referrer, country],
          doubles: [1],
        });
      } catch (error) {
        logFailure("analytics.record_hit")(error);
      }
    })(),
  );
}
