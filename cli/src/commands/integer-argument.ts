import { UsageError } from "../types";
import type { Ctx } from "../types";
/** Require a whole-number argument before addressing a version. */
export function intArg(ctx: Ctx, name: string): number {
  const raw = ctx.arg(name);
  if (!/^\d+$/.test(raw)) throw new UsageError(`<${name}> must be a whole number (got "${raw}")`);
  return Number(raw);
}
