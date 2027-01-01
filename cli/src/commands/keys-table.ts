import { table, when } from "../output";
import type { accessReplies } from "../replies/access";
import type { Result } from "../replies/check";
import type { Ctx } from "../types";

type Key = Result<typeof accessReplies.keysList>["keys"][number];
/** Format API keys and connected applications without their secrets. */
export const keysTable = (keys: Key[], ctx: Ctx): string =>
  keys.length === 0
    ? ctx.out.style.dim("None.")
    : table(
        ["ID", "NAME", "KEY", "KIND", "LAST USED", "CREATED"],
        keys.map((key) => [
          key.id,
          key.appName ? `${key.name} (${key.appName})` : key.name,
          `${key.prefix}...`,
          key.kind,
          when(key.lastUsedAt),
          when(key.createdAt),
        ]),
        ctx.out.style,
      );
