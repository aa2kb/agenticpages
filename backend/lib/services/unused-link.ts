import type { SQL } from "drizzle-orm";
import { and, eq, gt, isNull } from "drizzle-orm";

import { pageInvites } from "../../db/schema";

/** Match a link only while it is unused and in date. */
export const unusedLink = (tokenHash: string): SQL | undefined =>
  and(
    eq(pageInvites.tokenHash, tokenHash),
    gt(pageInvites.expiresAt, new Date()),
    isNull(pageInvites.usedAt),
  );
