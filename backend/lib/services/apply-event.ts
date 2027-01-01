import { z } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";

import { users } from "../../db/schema";
import type { Db } from "../helpers/db";
import { HttpError } from "../helpers/errors";
import type { Bindings } from "../types";
import { markDeleted } from "./account-access";
import { identityFrom } from "./identity-from";
import { unavailable } from "./identity-unavailable";
import { lockSubject } from "./lock-subject";
import { readClerkUser } from "./read-clerk-user";
import { syncUser } from "./users";

const subject = z.object({ id: z.string().min(1) });
/** Apply an identity event without replacing newer account state. */
export async function applyEvent(
  db: Db,
  env: Bindings,

  { type, data, timestamp }: { type: string; data: unknown; timestamp: number },
): Promise<"deleted" | "ignored" | "absent" | "applied"> {
  if (!["user.created", "user.updated", "user.deleted"].includes(type)) return "ignored";

  const parsed = subject.safeParse(data);
  if (
    !parsed.success ||
    !Number.isSafeInteger(timestamp) ||
    timestamp <= 0 ||
    !Number.isFinite(new Date(timestamp).getTime())
  ) {
    throw new HttpError(400, "bad_event", "Invalid account event");
  }

  const { id } = parsed.data;
  return db.transaction(async (tx) => {
    await lockSubject(tx, id);
    const [known] = await tx
      .select({ deleted: users.deletedAt })
      .from(users)
      .where(eq(users.clerkId, id));
    if (known?.deleted) return "ignored";
    if (type === "user.deleted") {
      return (await markDeleted(tx, id, new Date(timestamp))) ? "deleted" : "ignored";
    }
    if (!env.CLERK_SECRET_KEY) throw unavailable();
    const who = known ? identityFrom(data) : await readClerkUser(env.CLERK_SECRET_KEY, id);
    // This result is possible only when the subject was absent locally and
    // the provider explicitly confirmed absence under the same subject lock.
    if (!who) return "absent";
    const result = await syncUser(tx, env, who);
    return result.changed ? "applied" : "ignored";
  });
}
