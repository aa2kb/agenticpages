import { sha256Hex } from "../helpers/hash";

/** Bind a reader verification code to its email address. */

export const codeHash = async (email: string, code: string): Promise<string> =>
  sha256Hex(`reader|${email}|${code}`);
