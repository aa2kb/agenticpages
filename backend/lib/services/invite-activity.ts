import { eq } from "drizzle-orm";
import type { Context } from "hono";

import { inviteMessages } from "../../db/schema";
import { sha256Hex } from "../helpers/hash";
import { randomSecret } from "../helpers/ids";
import type { AppEnv } from "../types";
import { messageId } from "./message-id";

export { invitationImage } from "./invitation-image";
export { recordLink } from "./record-link";
/** Record an invitation before sending and return its delivery tracking hooks. */
export async function startMessage(
  c: Context<AppEnv>,
  shareId: string,

  { hash, detailed }: { hash: string; detailed: boolean },
): Promise<{ pixel: string | null; accepted: () => Promise<void> }> {
  const id = await messageId(hash);
  const key = detailed ? randomSecret() : null;
  const pixelHash = key ? await sha256Hex(key) : null;
  await c.get("db").insert(inviteMessages).values({ id, shareId, pixelHash, created: Date.now() });
  return {
    pixel: key ? new URL(`/api/reader/open.gif?key=${key}`, c.env.APP_URL).href : null,
    // The mail provider may fetch the image before acknowledging the send.
    accepted: async () => {
      await c
        .get("db")
        .update(inviteMessages)
        .set({ sentAt: Date.now() })
        .where(eq(inviteMessages.id, id));
    },
  };
}
