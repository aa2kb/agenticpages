/** The CLI core: parses argv, runs one command, returns the exit code. All machine access goes through `io`. */
import { GLOBAL_FLAGS, bindArgs, parseArgv, splitCommand } from "./args";
import { createApi } from "./client";
import { COMMANDS } from "./commands";
import { resolveConfig } from "./config";
import { colorEnabled, makeOut, makeStyle } from "./output";
import { CliError, EXIT, UsageError } from "./types";
import type { Command, Config, Ctx, FlagSpec, Io, Style } from "./types";

export const VERSION = "0.1.0";
export const BIN = "agenticpages";

const GROUP_TITLES: Record<string, string> = {
  login: "Account",
  logout: "Account",
  whoami: "Account",
  status: "Account",
  skill: "Account",
  keys: "Account",
  connect: "Account",
  doctor: "Account",
  completion: "Account",
  workspaces: "Workspaces",
  members: "Workspaces",
  activity: "Workspaces",
  pages: "Browse and folders",
  dashboard: "Browse and folders",
  folders: "Browse and folders",
  stars: "Browse and folders",
  publish: "Publish",
  sites: "Pages",
  shares: "Pages",
  viewers: "Pages",
  versions: "Versions and files",
  files: "Versions and files",
  comments: "Comments",
  domains: "Domains",
  analytics: "Analytics",
  visitors: "Visitors",
  apps: "Admin",
  users: "Admin",
};

export function usageLine(cmd: Command): string {
  const args = cmd.args
    .map((a) => (a.variadic ? `<${a.name}...>` : a.required ? `<${a.name}>` : `[${a.name}]`))
    .join(" ");
  return `${BIN} ${cmd.path}${args ? ` ${args}` : ""}${cmd.flags.length > 0 ? " [options]" : ""}`;
}

export const flagLabel = (f: FlagSpec) =>
  `${f.alias ? `-${f.alias}, ` : ""}--${f.negatable ? `[no-]${f.name}` : f.name}${f.value ? ` ${f.value}` : ""}`;

function columns(rows: [string, string][], style: Style): string {
  const w = Math.max(0, ...rows.map(([a]) => a.length));
  return rows.map(([a, b]) => `  ${style.bold(a.padEnd(w))}  ${b}`).join("\n");
}

export function commandHelp(cmd: Command, style: Style): string {
  const parts = [cmd.summary, "", `${style.dim("Usage:")} ${usageLine(cmd)}`];
  if (cmd.args.length > 0) {
    parts.push(
      "",
      style.dim("Arguments:"),
      columns(
        cmd.args.map((a) => [a.name, a.description]),
        style,
      ),
    );
  }
  if (cmd.flags.length > 0) {
    parts.push(
      "",
      style.dim("Options:"),
      columns(
        cmd.flags.map((f) => [flagLabel(f), f.description]),
        style,
      ),
    );
  }
  parts.push(
    "",
    style.dim("Global options:"),
    columns(
      GLOBAL_FLAGS.filter((g) => !cmd.flags.some((f) => f.name === g.name)).map((f) => [
        flagLabel(f),
        f.description,
      ]),
      style,
    ),
  );
  parts.push("", style.dim("Examples:"), ...cmd.examples.map((e) => `  ${e}`));
  return parts.join("\n");
}

export function mainHelp(style: Style, only?: string): string {
  const groups = new Map<string, Command[]>();
  for (const c of COMMANDS) {
    const first = c.path.split(" ")[0]!;
    if (only && first !== only) continue;
    const title = GROUP_TITLES[first] ?? "Other";
    groups.set(title, [...(groups.get(title) ?? []), c]);
  }
  const parts = [
    only
      ? `${BIN} ${only}: commands`
      : `AgenticPages CLI ${VERSION}. Publish and share AI-made pages with your team. Alias: ap.`,
    "",
    `${style.dim("Usage:")} ${BIN} <command> [arguments] [options]`,
  ];
  for (const [title, cmds] of groups) {
    parts.push(
      "",
      style.dim(`${title}:`),
      columns(
        cmds.map((c) => [c.path, c.summary]),
        style,
      ),
    );
  }
  parts.push(
    "",
    style.dim("Global options:"),
    columns(
      GLOBAL_FLAGS.map((f) => [flagLabel(f), f.description]),
      style,
    ),
  );
  parts.push(
    "",
    `Run \`${BIN} <command> --help\` for a command's options and examples.`,
    "Exit codes: 0 ok, 1 error, 2 wrong usage, 3 not signed in or not allowed, 4 not found.",
    "Docs: https://agenticpages.dev/docs  API: https://agenticpages.dev/docs/api-reference",
  );
  return parts.join("\n");
}

function permissionText(err: CliError, cmd: Command | null): string {
  if (err.status === 403) {
    return `Not allowed: ${err.message}${cmd?.summary.startsWith("Admins:") ? " (this command needs an admin account)" : ""}`;
  }
  if (err.status === 404 && !/^no |not found|isn't|doesn't/i.test(err.message)) {
    return `Not found: ${err.message}`;
  }
  return err.message;
}

/**
 * Runs the CLI and returns the exit code (see EXIT): 0 ok, 1 error, 2 wrong usage,
 * 3 not signed in or not allowed (401, 403), 4 not found (404).
 * Never asks a question when stdin is not a terminal: destructive commands then need --yes.
 */
export async function runCli(argv: string[], io: Io): Promise<number> {
  const wantsJson = argv.includes("--json");
  const style = makeStyle(colorEnabled(io, argv.includes("--no-color")));
  let cmd: Command | null = null;
  try {
    const { words, rest } = splitCommand(
      argv,
      COMMANDS.map((c) => c.path),
    );
    cmd = COMMANDS.find((c) => c.path === words.join(" ")) ?? null;

    if (!cmd) {
      const loose = parseArgv(
        rest.filter((t) => t.startsWith("-")),
        GLOBAL_FLAGS,
      );
      if (loose.flags.version) {
        io.stdout(wantsJson ? `${JSON.stringify({ version: VERSION })}\n` : `${VERSION}\n`);
        return EXIT.ok;
      }
      const stray = rest.find((t) => !t.startsWith("-"));
      if (stray && words.length === 0) {
        throw new UsageError(
          `Unknown command "${stray}"`,
          `Run \`${BIN} --help\` to see every command.`,
        );
      }
      const help = mainHelp(style, words[0]);
      if (loose.flags.help || argv.length === 0) {
        io.stdout(`${help}\n`);
        return 0;
      }
      io.stderr(`${help}\n`);
      return EXIT.usage;
    }

    const specs = [
      ...cmd.flags,
      ...GLOBAL_FLAGS.filter((g) => !cmd!.flags.some((f) => f.name === g.name)),
    ];
    const parsed = parseArgv(rest, specs);
    if (parsed.flags.help) {
      io.stdout(`${commandHelp(cmd, style)}\n`);
      return 0;
    }
    if (parsed.flags.version) {
      io.stdout(`${VERSION}\n`);
      return 0;
    }
    const usage = `Usage: ${usageLine(cmd)}`;
    const bound = bindArgs(cmd.args, parsed.positionals, usage);
    const f = parsed.flags;
    const config: Config = await resolveConfig(io, {
      "api-url": f["api-url"] as string | undefined,
      key: cmd.path === "login" ? undefined : (f.key as string | undefined),
    });
    // --json wins over --quiet: a script asking for JSON gets JSON.
    const out = makeOut(io, {
      json: Boolean(f.json),
      quiet: Boolean(f.quiet) && !f.json,
      color: colorEnabled(io, Boolean(f["no-color"])),
    });
    const yes = Boolean(f.yes);
    const command = cmd;
    const ctx: Ctx = {
      io,
      api: createApi(io, config.apiUrl, config.key, { onRetry: out.info }),
      config,
      out,
      yes,
      arg(name) {
        const v = bound[name];
        if (typeof v !== "string") throw new UsageError(`Missing <${name}>`, usage);
        return v;
      },
      optArg: (name) => (typeof bound[name] === "string" ? bound[name] : undefined),
      rest: (name) => (Array.isArray(bound[name]) ? bound[name] : []),
      str: (name) => (typeof f[name] === "string" ? f[name] : undefined),
      num: (name) => (typeof f[name] === "number" ? f[name] : undefined),
      bool: (name) => (typeof f[name] === "boolean" ? f[name] : undefined),
      has: (name) => f[name] !== undefined,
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
    await command.run(ctx);
    return 0;
  } catch (error) {
    const err =
      error instanceof CliError
        ? error
        : new CliError((error as Error)?.message ?? String(error), { code: "unexpected_error" });
    if (err.reported) return err.exit;
    const message = permissionText(err, cmd);
    if (wantsJson) {
      io.stdout(
        `${JSON.stringify({ error: { code: err.code, message, status: err.status } }, null, 2)}\n`,
      );
    }
    io.stderr(`${style.red("error:")} ${message} ${style.dim(`(${err.code})`)}\n`);
    if (err.hint) io.stderr(`${err.hint}\n`);
    if (!(error instanceof CliError) && io.env.AGENTICPAGES_DEBUG) {
      io.stderr(`${(error as Error)?.stack ?? ""}\n`);
    }
    return err.exit;
  }
}
