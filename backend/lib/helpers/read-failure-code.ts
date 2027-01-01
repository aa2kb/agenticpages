const SAFE_CODE = /^[A-Za-z0-9_]{1,64}$/u;
/** How many wrapped errors are searched for a code. */
const MAX_DEPTH = 5;

function readOwnCode(error: object): string | null {
  const code = "code" in error ? error.code : undefined;
  return typeof code === "string" && SAFE_CODE.test(code) ? code : null;
}

/** The error's own code, else the code of the error it wraps, else its class name. Never its message. */
export function readFailureCode(error: unknown): string {
  let current = error;
  for (let depth = 0; depth < MAX_DEPTH && current instanceof Error; depth += 1) {
    const code = readOwnCode(current);
    if (code !== null) return code;
    current = current.cause;
  }
  if (typeof current === "object" && current !== null) {
    const code = readOwnCode(current);
    if (code !== null) return code;
  }
  return error instanceof Error && SAFE_CODE.test(error.name) ? error.name : "unknown";
}
