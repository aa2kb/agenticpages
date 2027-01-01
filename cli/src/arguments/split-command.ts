import { GLOBAL_FLAGS } from "./globals";
import { isFlagToken } from "./is-flag";
/** Global flags that take a separate value (`--api-url X`). */
const VALUE_GLOBALS: ReadonlySet<string> = new Set(
  GLOBAL_FLAGS.filter((f) => f.type !== "boolean").map((f) => f.name),
);
function commandPrefixes(paths: string[]): Set<string> {
  const prefixes = new Set<string>();
  for (const path of paths) {
    const words = path.split(" ");
    for (let i = 1; i <= words.length; i++) prefixes.add(words.slice(0, i).join(" "));
  }
  return prefixes;
}
function hasSeparateValue(token: string): boolean {
  return token.startsWith("--") && !token.includes("=") && VALUE_GLOBALS.has(token.slice(2));
}
/**
 * Splits argv into the command words and the rest.
 * Words are matched against known command paths, so `sites get st_1` yields words `sites get` and rest `st_1`.
 * Flags may come before or between the words.
 */
export function splitCommand(argv: string[], paths: string[]): { words: string[]; rest: string[] } {
  const prefixes = commandPrefixes(paths);
  const words: string[] = [];
  const rest: string[] = [];
  const tokens = argv.values();
  let closed = false;
  for (const token of tokens) {
    if (token === "--") {
      rest.push(token, ...tokens);
      break;
    }
    if (isFlagToken(token)) {
      rest.push(token);
      if (!hasSeparateValue(token)) continue;
      const next = tokens.next();
      if (!next.done) rest.push(next.value);
      continue;
    }
    if (!closed && prefixes.has([...words, token].join(" "))) words.push(token);
    else {
      closed = true;
      rest.push(token);
    }
  }
  return { words, rest };
}
