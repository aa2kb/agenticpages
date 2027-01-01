import { debugStack } from "./debug-stack";
import { errorMessage } from "./error-message";
import { CliError } from "./types";
import type { Command, Io, Style } from "./types";

function permissionText(err: CliError, cmd: Command | null): string {
  if (err.status === 403) {
    return `Not allowed: ${err.message}${cmd?.summary.startsWith("Admins:") ? " (this command needs an admin account)" : ""}`;
  }
  if (err.status === 404 && !/^no |not found|isn't|doesn't/i.test(err.message)) {
    return `Not found: ${err.message}`;
  }
  return err.message;
}
/** Preserve JSON error output alongside the terminal message and exit status. */
export function reportCliError(
  error: unknown,
  cmd: Command | null,
  options: { io: Io; style: Style; wantsJson: boolean },
): number {
  const { io, style, wantsJson } = options;
  const err =
    error instanceof CliError
      ? error
      : new CliError(errorMessage(error), { code: "unexpected_error" });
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
    io.stderr(`${debugStack(error)}\n`);
  }
  return err.exit;
}
