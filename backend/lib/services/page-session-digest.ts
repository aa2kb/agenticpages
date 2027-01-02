import { sha256Hex } from "../helpers/hash";

/** The mark of page sessions that an emailed code started. */
export const PROVEN = "code:";

/** How we store the secret of a page session that an emailed code started. */
export const pageSessionDigest = async (secret: string): Promise<string> =>
  PROVEN + (await sha256Hex(secret));
