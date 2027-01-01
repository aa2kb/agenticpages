import { readFailureCode } from "./read-failure-code";

/** PostgreSQL's code for a value that must be unique and already exists. */
const UNIQUE_VIOLATION = "23505";

/** True when a write failed because the value is already taken. */
export function isUniqueViolation(error: unknown): boolean {
  return readFailureCode(error) === UNIQUE_VIOLATION;
}
