import { and, eq, isNull, sql } from "drizzle-orm";

import { apiKeys } from "../../db/schema";
import type { ApiKey } from "../../db/schema";
import type { Db } from "../helpers/db";
import { badRequest } from "../helpers/errors";
import { sha256Hex } from "../helpers/hash";
import { newId, randomSecret } from "../helpers/ids";
import { requireRow } from "../helpers/require-row";
import { API_KEY_PREFIX } from "../middleware/auth";
import { whileActive } from "../services/account-access";

export const MAX_KEYS_PER_USER = 50;

const PREFIX_LENGTH = 11;
type KeyOptions = { name: string; kind: ApiKey["kind"]; appRowId?: string | null };
/** Creates a key and returns it with its secret (shown once). Adds to existing keys, never replaces them. */
export async function issueKey(
  db: Db,
  userId: string,

  { name, kind, appRowId = null }: KeyOptions,
): Promise<{ secret: string; row: ApiKey }> {
  return whileActive(db, userId, async (client) => {
    const [{ total } = { total: 0 }] = await client
      .select({ total: sql<number>`count(*)` })
      .from(apiKeys)
      .where(and(eq(apiKeys.userId, userId), isNull(apiKeys.revokedAt)));
    if (total >= MAX_KEYS_PER_USER) {
      throw badRequest(
        `You can have up to ${MAX_KEYS_PER_USER} API keys. Revoke one first`,
        "key_limit",
      );
    }
    const secret = `${API_KEY_PREFIX}${randomSecret(24)}`;
    const [row] = await client
      .insert(apiKeys)
      .values({
        id: newId("ak"),
        userId,
        name,
        keyHash: await sha256Hex(secret),
        keyPrefix: secret.slice(0, PREFIX_LENGTH),
        kind,
        appRowId,
      })
      .returning();
    return { secret, row: requireRow(row) };
  });
}
