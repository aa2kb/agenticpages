/** Tells whether the computer refused something, such as a missing or unreadable file. */
export function isSystemError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "syscall" in error;
}
