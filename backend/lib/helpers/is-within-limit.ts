import { HttpError } from "./errors";
import { logFailure } from "./log-failure";

/** Tells whether a rate limit let the request through. Also false when the count can't be kept. */
export async function isWithinLimit(check: Promise<unknown>): Promise<boolean> {
  try {
    await check;
    return true;
  } catch (error) {
    if (!(error instanceof HttpError)) logFailure("rate_limit.count")(error);
    return false;
  }
}
