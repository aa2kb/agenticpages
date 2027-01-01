import { CliError } from "../types";
/** Require an HTTP origin before reading its profile. */
export function normalizeApiUrl(input: string): string {
  let address: URL;
  try {
    address = new URL(input);
  } catch {
    throw new CliError(`"${input}" is not a valid address for --api-url`, {
      code: "usage",
      exit: 2,
    });
  }
  if (address.protocol !== "https:" && address.protocol !== "http:") {
    throw new CliError("--api-url must start with https:// (or http:// for local testing)", {
      code: "usage",
      exit: 2,
    });
  }
  return address.origin;
}
