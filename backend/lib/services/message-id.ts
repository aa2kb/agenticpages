import { sha256Hex } from "../helpers/hash";

// Tie a redemption to exactly one send, even during a resend. Neither secret goes into the timeline.

/** Derive a per-send activity identifier without retaining the invitation secret. */

export const messageId = async (hash: string): Promise<string> =>
  sha256Hex(`invite-message:${hash}`);
