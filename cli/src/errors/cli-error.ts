import { exitForStatus } from "./exit";
/** An expected failure. The exit code follows the HTTP status unless given: see EXIT. */
export class CliError extends Error {
  code: string;
  exit: number;
  status: number | null;
  hint: string | null;
  /** The command already printed its result (e.g. `doctor`): only set the exit code, print nothing more. */
  reported: boolean;
  constructor(
    message: string,
    opts: {
      code?: string;
      exit?: number;
      status?: number | null;
      hint?: string | null;
      reported?: boolean;
    } = {},
  ) {
    super(message);
    this.name = "CliError";
    this.code = opts.code ?? "error";
    this.exit = opts.exit ?? exitForStatus(opts.status);
    this.status = opts.status ?? null;
    this.hint = opts.hint ?? null;
    this.reported = opts.reported ?? false;
  }
}
