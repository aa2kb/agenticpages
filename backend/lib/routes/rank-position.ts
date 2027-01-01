import { badRequest } from "../helpers/errors";
import { verifyToken } from "../helpers/hash";
import type { z } from "../helpers/openapi";
import { rankCursor } from "../helpers/token-claims";

/** Accept a ranking cursor only for the original query, actor and operation. */
export async function rankPosition(
  secret: string,
  cursor: string | undefined,
  { operation, scope }: { operation: "dashboard" | "reports"; scope: string },
): Promise<z.infer<typeof rankCursor> | null> {
  if (!cursor) return null;
  const resume = await verifyToken(secret, cursor, rankCursor);
  if (resume?.t !== operation || resume.scope !== scope) {
    throw badRequest(
      operation === "reports"
        ? "Expired or mismatched report cursor"
        : "Expired or mismatched dashboard cursor",
    );
  }
  return resume;
}
