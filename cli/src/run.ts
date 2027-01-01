/** The CLI core: parses argv, runs one command, returns the exit code. All machine access goes through `io`. */
import { GLOBAL_FLAGS, parseArgv, splitCommand } from "./args";
import { commandContext } from "./command-context";
import { commandFlags } from "./command-flags";
import { COMMANDS } from "./commands";
import { commandHelp } from "./help/command-help";
import { BIN, VERSION } from "./help/identity";
import { mainHelp } from "./help/main-help";
import { colorEnabled, makeStyle } from "./output";
import { reportCliError } from "./report-cli-error";
import { EXIT, UsageError } from "./types";
import type { Command, Io, Style } from "./types";

function rootHelp(
  io: Io,
  selection: ReturnType<typeof splitCommand>,
  options: { style: Style; wantsJson: boolean; empty: boolean },
): number {
  const { words, rest } = selection;
  const { style, wantsJson, empty } = options;
  const loose = parseArgv(
    rest.filter((t) => t.startsWith("-")),
    GLOBAL_FLAGS,
  );
  if (loose.flags.version === true) {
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
  if (Boolean(loose.flags.help) || empty) {
    io.stdout(`${help}\n`);
    return 0;
  }
  io.stderr(`${help}\n`);
  return EXIT.usage;
}
/**
 * Runs the CLI and returns the exit code (see EXIT): 0 ok, 1 error, 2 wrong usage,
 * 3 not signed in or not allowed (401, 403), 4 not found (404).
 * Never asks a question when stdin is not a terminal: destructive commands then need --yes.
 */
export async function runCli(argv: string[], io: Io): Promise<number> {
  const wantsJson = argv.includes("--json");
  const style = makeStyle({
    color: colorEnabled(io, { noColorFlag: argv.includes("--no-color") }),
  });
  let cmd: Command | null = null;
  try {
    const { words, rest } = splitCommand(
      argv,
      COMMANDS.map((c) => c.path),
    );
    cmd = COMMANDS.find((c) => c.path === words.join(" ")) ?? null;
    if (!cmd) return rootHelp(io, { words, rest }, { style, wantsJson, empty: argv.length === 0 });
    const parsed = parseArgv(rest, commandFlags(cmd));
    if (parsed.flags.help === true) {
      io.stdout(`${commandHelp(cmd, style)}\n`);
      return 0;
    }
    if (parsed.flags.version === true) {
      io.stdout(`${VERSION}\n`);
      return 0;
    }
    const context = await commandContext(io, cmd, parsed);
    await cmd.run(context);
    return EXIT.ok;
  } catch (error) {
    return reportCliError(error, cmd, { io, style, wantsJson });
  }
}
