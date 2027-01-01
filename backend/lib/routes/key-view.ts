import type { ApiKey } from "../../db/schema";

/** Return public key metadata, excluding the secret and its hash. */

export const keyView = (
  key: ApiKey,
  appName: string | null = null,
): {
  id: string;
  name: string;
  prefix: string;
  kind: "app" | "user" | "device";
  appName: string | null;
  lastUsedAt: string | null;
  createdAt: string;
} => ({
  id: key.id,
  name: key.name,
  prefix: key.keyPrefix,
  kind: key.kind,
  appName,
  lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
  createdAt: key.createdAt.toISOString(),
});
