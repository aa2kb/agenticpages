/** How far a piece of code is over a limit, and where. */
export type Overrun = { readonly subject?: string; readonly weight: number };

const limitRules: ReadonlySet<string> = new Set([
  "complexity",
  "max-depth",
  "max-lines",
  "max-lines-per-function",
  "max-params",
]);

function readNumber(message: string, pattern: RegExp): number | undefined {
  const found = pattern.exec(message)?.[1];
  return found === undefined ? undefined : Number(found);
}

/** Reads the function name and the excess from a limit message. Other rules weigh 1. */
export function readLimit(rule: string, message: string): Overrun {
  if (!limitRules.has(rule)) return { weight: 1 };
  const actual = readNumber(message, /(?:\(|complexity of )(\d+)/u);
  const maximum = readNumber(message, /Maximum allowed is (\d+)/u);
  if (actual === undefined || maximum === undefined) throw new Error(`Unknown limit: ${message}`);
  const subject = /[`'](?<name>[^`']+)[`']/u.exec(message)?.groups?.name;
  return { weight: actual - maximum, ...(subject !== undefined && { subject }) };
}
