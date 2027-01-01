import { UsageError } from "../types";
import type { Ctx } from "../types";

const KINDS = ["page", "presentation", "website", "app"];
/** Validate the optional site kind supplied to create and update. */
export function checkKind(ctx: Ctx): string | undefined {
  const kind = ctx.str("kind");
  if (kind !== undefined && !KINDS.includes(kind)) {
    throw new UsageError(`--kind must be ${KINDS.join(", ")} (got "${kind}")`);
  }
  return kind;
}
