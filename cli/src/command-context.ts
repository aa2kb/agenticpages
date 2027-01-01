import { bindArgs } from "./args";
import type { Parsed } from "./args";
import { createApi } from "./client";
import { resolveConfig } from "./config";
import { usageLine } from "./help/usage-line";
import { colorEnabled, makeOut } from "./output";
import { stringFlag } from "./string-flag";
import { CliError, UsageError } from "./types";
import type { Command, Config, Ctx, Io } from "./types";
/** Bind arguments and build a command's authenticated API, confirmation prompt and output modes. */
export async function commandContext(io: Io, cmd: Command, parsed: Parsed): Promise<Ctx> {
  const usage = `Usage: ${usageLine(cmd)}`;
  const bound = bindArgs(cmd.args, parsed.positionals, usage);
  const flags = parsed.flags;
  const config: Config = await resolveConfig(io, {
    "api-url": stringFlag(flags["api-url"]),
    key: cmd.path === "login" ? undefined : stringFlag(flags.key),
  });
  // --json wins over --quiet: a script asking for JSON gets JSON.
  const json = Boolean(flags.json);
  const out = makeOut(io, {
    json,
    quiet: Boolean(flags.quiet) && !json,
    color: colorEnabled(io, Boolean(flags["no-color"])),
  });
  const yes = Boolean(flags.yes);
  return {
    io,
    api: createApi(io, config.apiUrl, config.key, { onRetry: out.info }),
    config,
    out,
    yes,
    arg(name) {
      const value = bound[name];
      if (typeof value !== "string") throw new UsageError(`Missing <${name}>`, usage);
      return value;
    },
    optArg: (name) => (typeof bound[name] === "string" ? bound[name] : undefined),
    rest: (name) => (Array.isArray(bound[name]) ? bound[name] : []),
    str: (name) => stringFlag(flags[name]),
    num: (name) => (typeof flags[name] === "number" ? flags[name] : undefined),
    bool: (name) => (typeof flags[name] === "boolean" ? flags[name] : undefined),
    has: (name) => flags[name] !== undefined,
    async confirm(question) {
      if (yes) return;
      if (!io.stdinTTY) {
        throw new UsageError(
          `${question} Not asking: stdin is not a terminal.`,
          "Pass --yes to confirm.",
        );
      }
      if (!(await io.confirm(`${question} [y/N] `))) {
        throw new CliError("Cancelled. Nothing was changed.", { code: "cancelled" });
      }
    },
  };
}
