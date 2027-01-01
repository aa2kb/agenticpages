/** Shared types for the AgenticPages CLI. Zero dependencies: only `node:` modules and global fetch. */

export type FlagType = "string" | "number" | "boolean";
export type FlagValue = string | number | boolean;

export type FlagSpec = {
  /** Long name without dashes, e.g. `subdomain`. */
  name: string;
  type: FlagType;
  description: string;
  /** Single-letter alias, e.g. `y` for `-y`. */
  alias?: string;
  /** Placeholder shown in help for string and number flags, e.g. `<file>`. */
  value?: string;
  /** Boolean flags with `negatable` also accept `--no-<name>`. */
  negatable?: boolean;
};

export type ArgSpec = { name: string; description: string; required?: boolean; variadic?: boolean };

/** Everything the CLI needs from the machine. Tests pass fakes, so no network or home folder is touched. */
export type Io = {
  env: Record<string, string | undefined>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  fetch: typeof fetch;
  cwd: string;
  home: string;
  /** stdin is a terminal: only then may the CLI ask questions. Otherwise it runs non-interactively. */
  stdinTTY: boolean;
  /** stdout is a terminal: colours and tables for people. */
  stdoutTTY: boolean;
  /** stderr is a terminal: the live progress line. */
  stderrTTY: boolean;
  /** Milliseconds since the epoch (the clock check in `doctor`). */
  now: () => number;
  nodeVersion: string;
  sleep: (ms: number) => Promise<void>;
  /** Best effort: open a URL in the browser. Never throws. */
  openUrl: (url: string) => Promise<void>;
  /** Ask a yes/no question on a terminal. */
  confirm: (question: string) => Promise<boolean>;
  readStdin: () => Promise<string>;
  hostname: string;
};

export type Style = {
  bold: (s: string) => string;
  dim: (s: string) => string;
  red: (s: string) => string;
  green: (s: string) => string;
  yellow: (s: string) => string;
  cyan: (s: string) => string;
};

export type Config = {
  apiUrl: string;
  key: string | null;
  keySource: "flag" | "env" | "file" | null;
};

/** Calls the API. See `client.ts`. */
export type Api = {
  readonly apiUrl: string;
  readonly hasKey: boolean;
  request: <T>(method: string, path: string, opts: RequestOptions<T>) => Promise<T>;
  /** Plain request to any URL without the API key (presigned uploads, skill text). */
  external: (url: string, init: RequestInit) => Promise<Response>;
};

export type RequestOptions<T> = {
  check: (input: unknown) => input is T;
  binary?: boolean;
  query?: Record<string, string | number | boolean | undefined>;
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
  /** Safe to send twice. GET, PUT and DELETE always are; set it on a POST that changes nothing when repeated. */
  idempotent?: boolean;
};

export type Out = {
  json: boolean;
  quiet: boolean;
  style: Style;
  /**
   * The result of the command: JSON in `--json` mode, otherwise the human text.
   * With `--quiet`, only `brief` (the one value a script wants: an id, a URL, one per line for lists), or nothing.
   */
  data: (value: unknown, human: () => string, brief?: () => string) => void;
  /** A status line on stderr, so that stdout stays clean for `--json`. Silent with `--quiet`. */
  info: (text: string) => void;
  /** A live progress line that rewrites itself. Only on a terminal, never with `--quiet`. */
  progress: (text: string) => void;
  /** Ends the progress line, if one is showing. */
  progressDone: () => void;
};

export type Ctx = {
  io: Io;
  api: Api;
  config: Config;
  out: Out;
  yes: boolean;
  /** A positional argument. Throws a usage error when it is missing. */
  arg: (name: string) => string;
  optArg: (name: string) => string | undefined;
  /** The values of a variadic argument. */
  rest: (name: string) => string[];
  str: (flag: string) => string | undefined;
  num: (flag: string) => number | undefined;
  /** `true`, `false`, or `undefined` when the flag was not given. */
  bool: (flag: string) => boolean | undefined;
  has: (flag: string) => boolean;
  /** Ask before something destructive; skipped with `--yes`. */
  confirm: (question: string) => Promise<void>;
};

export type Command = {
  /** Words that select the command. For API-backed commands this equals the operation's `cli` string. */
  path: string;
  summary: string;
  /** operationIds this command calls. */
  ops: string[];
  args: ArgSpec[];
  flags: FlagSpec[];
  examples: string[];
  /** True when the command is not a one-to-one wrapper of an operation's `cli` string (local or composed). */
  composite?: boolean;
  run: (ctx: Ctx) => void | Promise<void>;
};

/** Stable exit codes. Scripts can rely on them; they are documented in docs/features/cli.md. */
export const EXIT = { ok: 0, error: 1, usage: 2, auth: 3, notFound: 4 } as const;

/** The exit code for an HTTP status: 3 for 401 and 403, 4 for 404, else 1. */
export const exitForStatus = (status: number | null | undefined): number =>
  status === 401 || status === 403 ? EXIT.auth : status === 404 ? EXIT.notFound : EXIT.error;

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

export class UsageError extends CliError {
  constructor(message: string, hint: string | null = null) {
    super(message, { code: "usage", exit: EXIT.usage, hint });
    this.name = "UsageError";
  }
}
