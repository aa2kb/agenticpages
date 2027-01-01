import { UsageError } from "./types";
import type { ArgSpec, FlagSpec, FlagValue } from "./types";

export const GLOBAL_FLAGS: FlagSpec[] = [
  {
    name: "json",
    type: "boolean",
    description: "Print the result as JSON (stable, for scripts and agents).",
  },
  {
    name: "api-url",
    type: "string",
    value: "<url>",
    description: "API address. Default https://agenticpages.dev, or AGENTICPAGES_API_URL.",
  },
  {
    name: "key",
    type: "string",
    value: "<key>",
    description: "API key to use. Default AGENTICPAGES_API_KEY, then the key saved by `login`.",
  },
  {
    name: "quiet",
    type: "boolean",
    alias: "q",
    description:
      "Print only the essential value (an id, a URL, one item per line), or nothing. No status lines.",
  },
  {
    name: "yes",
    type: "boolean",
    alias: "y",
    description:
      "Don't ask for confirmation. Required for destructive commands when stdin is not a terminal.",
  },
  { name: "no-color", type: "boolean", description: "Turn off colors (also NO_COLOR=1)." },
  { name: "help", type: "boolean", alias: "h", description: "Show help." },
  { name: "version", type: "boolean", alias: "v", description: "Show the CLI version." },
];

export type Parsed = { positionals: string[]; flags: Record<string, FlagValue> };

/** Global flags that take a separate value (`--api-url X`). */
const VALUE_GLOBALS: ReadonlySet<string> = new Set(
  GLOBAL_FLAGS.filter((f) => f.type !== "boolean").map((f) => f.name),
);

const isFlagToken = (t: string) => t.startsWith("-") && t !== "-" && !/^-\d/.test(t);

/**
 * Splits argv into the command words and the rest.
 * Words are matched against known command paths, so `sites get st_1` yields words `sites get` and rest `st_1`.
 * Flags may come before or between the words.
 */
export function splitCommand(argv: string[], paths: string[]): { words: string[]; rest: string[] } {
  const prefixes = new Set<string>();
  for (const p of paths) {
    const w = p.split(" ");
    for (let i = 1; i <= w.length; i++) prefixes.add(w.slice(0, i).join(" "));
  }
  const words: string[] = [];
  const rest: string[] = [];
  let closed = false;
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    if (t === "--") {
      rest.push(...argv.slice(i));
      break;
    }
    if (isFlagToken(t)) {
      rest.push(t);
      const name = t.startsWith("--") ? t.slice(2) : "";
      if (!t.includes("=") && VALUE_GLOBALS.has(name) && i + 1 < argv.length) rest.push(argv[++i]!);
      continue;
    }
    if (!closed && prefixes.has([...words, t].join(" "))) words.push(t);
    else {
      closed = true;
      rest.push(t);
    }
  }
  return { words, rest };
}

export function parseArgv(tokens: string[], specs: FlagSpec[]): Parsed {
  const byName = new Map(specs.map((s) => [s.name, s]));
  const byAlias = new Map(specs.filter((s) => s.alias).map((s) => [s.alias!, s]));
  const positionals: string[] = [];
  const flags: Record<string, FlagValue> = {};

  const setValue = (spec: FlagSpec, raw: string | undefined, shown: string) => {
    if (spec.type === "boolean") {
      if (raw === undefined || raw === "true") flags[spec.name] = true;
      else if (raw === "false") flags[spec.name] = false;
      else throw new UsageError(`${shown} is a switch and takes no value (got "${raw}")`);
    } else if (spec.type === "number") {
      const n = Number(raw);
      if (raw === undefined || raw.trim() === "" || !Number.isFinite(n)) {
        throw new UsageError(
          `${shown} needs a number${raw === undefined ? "" : ` (got "${raw}")`}`,
        );
      }
      flags[spec.name] = n;
    } else {
      if (raw === undefined) throw new UsageError(`${shown} needs a value`);
      flags[spec.name] = raw;
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t === "--") {
      positionals.push(...tokens.slice(i + 1));
      break;
    }
    if (!isFlagToken(t)) {
      positionals.push(t);
      continue;
    }
    if (t.startsWith("--")) {
      const eq = t.indexOf("=");
      const name = eq === -1 ? t.slice(2) : t.slice(2, eq);
      const inline = eq === -1 ? undefined : t.slice(eq + 1);
      let spec = byName.get(name);
      if (spec) {
        let raw = inline;
        if (spec.type !== "boolean" && raw === undefined) {
          const next = tokens[i + 1];
          if (next === undefined || isFlagToken(next)) {
            throw new UsageError(`--${name} needs a value`);
          }
          raw = next;
          i++;
        }
        setValue(spec, raw, `--${name}`);
        continue;
      }
      if (name.startsWith("no-")) {
        spec = byName.get(name.slice(3));
        if (spec && spec.type === "boolean" && spec.negatable) {
          if (inline !== undefined) throw new UsageError(`--${name} takes no value`);
          flags[spec.name] = false;
          continue;
        }
      }
      throw new UsageError(
        `Unknown option --${name}`,
        "Run the command with --help to see its options.",
      );
    }
    const alias = t.slice(1);
    const spec = byAlias.get(alias);
    if (!spec) {
      throw new UsageError(
        `Unknown option ${t}`,
        "Run the command with --help to see its options.",
      );
    }
    if (spec.type === "boolean") flags[spec.name] = true;
    else {
      const next = tokens[++i];
      if (next === undefined) throw new UsageError(`${t} needs a value`);
      setValue(spec, next, t);
    }
  }
  return { positionals, flags };
}

/** Binds positionals to the command's argument list. */
export function bindArgs(
  specs: ArgSpec[],
  positionals: string[],
  usage: string,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  let i = 0;
  for (const spec of specs) {
    if (spec.variadic) {
      const values = positionals.slice(i);
      i = positionals.length;
      if (spec.required && values.length === 0) {
        throw new UsageError(`Missing <${spec.name}...>`, usage);
      }
      out[spec.name] = values;
      continue;
    }
    const v = positionals[i++];
    if (v === undefined) {
      if (spec.required) throw new UsageError(`Missing <${spec.name}>`, usage);
      continue;
    }
    out[spec.name] = v;
  }
  if (i < positionals.length) {
    throw new UsageError(`Unexpected argument "${positionals[i]}"`, usage);
  }
  return out;
}
