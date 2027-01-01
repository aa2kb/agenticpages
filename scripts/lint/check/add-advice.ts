const keepResult =
  "Don't add `void` when the call can return something: that throws the result away. Put a call without a result on its own line, and give any other call a type that returns its result.";

/** What to write instead, where following the linter would hide a type or lose a result. */
const advice: ReadonlyMap<string, string> = new Map([
  [
    "Unexpected implicit coercion to boolean",
    "Compare instead, such as `row !== undefined`. After `Boolean(row)` the compiler no longer knows that there is a row.",
  ],
  [
    "Void expressions returned from a function must be marked explicitly with the `void` operator.",
    keepResult,
  ],
  [
    "Void expressions used inside another expression must be moved to its own statement or marked explicitly with the `void` operator.",
    keepResult,
  ],
]);

/** Adds our own advice to a message of the linter, when there is any. */
export function addAdvice(message: string): string {
  const extra = advice.get(message);
  return extra === undefined ? message : `${message.replace(/\.$/u, "")}. ${extra}`;
}
