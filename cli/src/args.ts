import { isFlagToken } from "./arguments/is-flag";
import { UsageError } from "./types";
import type { FlagSpec, FlagValue } from "./types";

export { GLOBAL_FLAGS } from "./arguments/globals";
export { splitCommand } from "./arguments/split-command";
export { bindArgs } from "./arguments/bind";
export type Parsed = { positionals: string[]; flags: Record<string, FlagValue> };
type Values = Parsed["flags"];
type Tokens = IterableIterator<string>;
type Option = { spec: FlagSpec; shown: string; raw: string | undefined };
function numericFlag(raw: string | undefined, shown: string): number {
  const value = Number(raw);
  if (raw === undefined || raw.trim() === "" || !Number.isFinite(value)) {
    throw new UsageError(`${shown} needs a number${raw === undefined ? "" : ` (got "${raw}")`}`);
  }
  return value;
}
function flagValue({ spec, raw, shown }: Option): FlagValue {
  if (spec.type === "boolean") {
    if ((raw ?? "true") === "true") return true;
    if (raw === "false") return false;
    throw new UsageError(`${shown} is a switch and takes no value (got "${raw}")`);
  }
  if (spec.type === "number") {
    return numericFlag(raw, shown);
  }
  if (raw === undefined) throw new UsageError(`${shown} needs a value`);
  return raw;
}
function unknownOption(shown: string): never {
  throw new UsageError(
    `Unknown option ${shown}`,
    "Run the command with --help to see its options.",
  );
}
function longOption(token: string, byName: Map<string, FlagSpec>, tokens: Tokens): Option {
  const equals = token.indexOf("=");
  const name = equals === -1 ? token.slice(2) : token.slice(2, equals);
  const shown = `--${name}`;
  const spec = byName.get(name);
  if (!spec) {
    const positive = name.startsWith("no-") ? byName.get(name.slice(3)) : undefined;
    if (positive?.type !== "boolean" || !positive.negatable) unknownOption(shown);
    if (equals !== -1) throw new UsageError(`${shown} takes no value`);
    return { spec: positive, raw: "false", shown };
  }
  return {
    spec,
    shown,
    raw: longValue(
      { spec, shown, raw: equals === -1 ? undefined : token.slice(equals + 1) },
      tokens,
    ),
  };
}
function longValue({ spec, shown, raw }: Option, tokens: Tokens): string | undefined {
  if (spec.type === "boolean" || raw !== undefined) return raw;
  const next = tokens.next();
  if (next.done || isFlagToken(next.value)) throw new UsageError(`${shown} needs a value`);
  return next.value;
}
function shortOption(shown: string, aliases: Map<string, FlagSpec>, tokens: Tokens): Option {
  const spec = aliases.get(shown.slice(1));
  if (!spec) unknownOption(shown);
  if (spec.type === "boolean") return { spec, shown, raw: undefined };
  const next = tokens.next();
  if (next.done) throw new UsageError(`${shown} needs a value`);
  return { spec, shown, raw: next.value };
}
/** Parse long flags, aliases and positionals, stopping option handling after a double dash. */
export function parseArgv(args: string[], specs: FlagSpec[]): Parsed {
  const byName = new Map(specs.map((spec) => [spec.name, spec]));
  const aliases = new Map<string, FlagSpec>();
  for (const spec of specs) if (spec.alias) aliases.set(spec.alias, spec);
  const positionals: string[] = [];
  const flags: Values = {};
  const tokens = args.values();
  for (const token of tokens) {
    if (token === "--") {
      positionals.push(...tokens);
      break;
    }
    if (!isFlagToken(token)) {
      positionals.push(token);
      continue;
    }
    const option = token.startsWith("--")
      ? longOption(token, byName, tokens)
      : shortOption(token, aliases, tokens);
    flags[option.spec.name] = flagValue(option);
  }
  return { positionals, flags };
}
