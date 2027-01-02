import type { Context } from "hono";

import { limits, rateLimit } from "../helpers/ratelimit";
import type { AppEnv } from "../types";
import { requireInvitation } from "./require-invitation";
import { sendReaderCode } from "./send-reader-code";

/** Email a code to the invited address of a link that still works. The link holder never names an address. */
export async function sendInvitationCode(
  c: Context<AppEnv>,
  link: { token: string; signedIn: string | null },
): Promise<void> {
  const { email, tokenHash } = await requireInvitation(c, link);
  await rateLimit(c.get("db"), `invite:code:${tokenHash}`, limits.inviteCode);
  await sendReaderCode(c, email);
}
