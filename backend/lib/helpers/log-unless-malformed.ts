import { logFailure } from "./log-failure";

/** What the decoders throw for bad base64, ciphertext and JSON. */
const MALFORMED_INPUT: ReadonlySet<string> = new Set([
  "InvalidCharacterError",
  "OperationError",
  "SyntaxError",
]);

/** Like `logFailure`, but quiet when the input itself was malformed, which anyone can send us. */
export function logUnlessMalformed(operation: string): (error: unknown) => null {
  return function handle(error: unknown): null {
    if (error instanceof Error && MALFORMED_INPUT.has(error.name)) return null;
    return logFailure(operation)(error);
  };
}
