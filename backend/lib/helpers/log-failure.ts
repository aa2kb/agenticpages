import { readFailureCode } from "./read-failure-code";
import { writeLog } from "./write-log";

/** Handles a caught error by logging the operation that failed with the error's code. `error` is for what the caller notices. */
export function logFailure(
  operation: string,
  level: "error" | "warn" = "warn",
): (error: unknown) => null {
  return function handle(error: unknown): null {
    writeLog({ code: readFailureCode(error), level, operation });
    return null;
  };
}
