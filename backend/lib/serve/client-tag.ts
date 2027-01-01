import { sha256Hex } from "../helpers/hash";

// During a write freeze the normal one-use database ticket cannot be issued or consumed.
// Bind the short-lived encrypted handoff to this client and recheck the underlying grant on every read.

/** Bind a paused handoff to the client presenting it. */

export const clientTag = async (request: Request): Promise<string> =>
  sha256Hex(
    JSON.stringify([request.headers.get("cf-connecting-ip"), request.headers.get("user-agent")]),
  );
