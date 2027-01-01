import { parseArgs } from "node:util";

/** How this run was asked to work. */
export type Options = {
  /**
   * What to do with the list of known problems: make it, fail when it is out of date, shorten it, or
   * shorten it and add it to the commit.
   */
  readonly list: "create" | "exact" | "shorten" | "stage";
  readonly repositories: readonly string[];
  readonly shouldFix: boolean;
};

function chooseListMode(flags: {
  readonly "create-list"?: boolean;
  readonly exact?: boolean;
  readonly stage?: boolean;
}): Options["list"] {
  if (flags["create-list"] === true) return "create";
  if (flags.exact === true) return "exact";
  return flags.stage === true ? "stage" : "shorten";
}

/** Reads the command line: folders to check, and --fix, --stage, --exact or --create-list. */
export function parseOptions(args: readonly string[]): Options {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    args: [...args],
    options: {
      "create-list": { type: "boolean" },
      exact: { type: "boolean" },
      fix: { type: "boolean" },
      stage: { type: "boolean" },
    },
  });
  return {
    list: chooseListMode(values),
    repositories: positionals.length === 0 ? ["."] : positionals,
    shouldFix: values.fix === true,
  };
}
