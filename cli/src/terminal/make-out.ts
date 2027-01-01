import type { Io, Out } from "../types";
import { makeStyle } from "./styles";

const refreshInterval = 80;
const minimumColumns = 20;
const defaultWidth = 79;
/** Route data to stdout and progress to stderr, honoring the requested output mode. */
export function makeOut(
  io: Pick<Io, "stderrTTY" | "stdout" | "stderr" | "now" | "env">,
  opts: { json: boolean; color: boolean; quiet?: boolean },
): Out {
  const quiet = Boolean(opts.quiet);
  const live = io.stderrTTY && !quiet;
  let showing = false;
  let last = 0;
  const clear = (): void => {
    if (showing) io.stderr("\r\u001B[2K");
    showing = false;
  };
  return {
    json: opts.json,
    quiet,
    style: makeStyle(opts),
    data(value, human, brief) {
      clear();
      if (opts.json) io.stdout(`${JSON.stringify(value, null, 2)}\n`);
      else if (quiet) {
        const text = brief?.().replace(/\s+$/, "") ?? "";
        if (text) io.stdout(`${text}\n`);
      } else io.stdout(`${human().replace(/\s+$/, "")}\n`);
    },
    info(text) {
      if (quiet) return;
      clear();
      io.stderr(`${text}\n`);
    },
    progress(text) {
      if (!live) return;
      // At most ~12 redraws a second: a fast upload must not flood the terminal.
      const now = io.now();
      if (showing && now - last < refreshInterval) return;
      last = now;
      const width =
        Number(io.env.COLUMNS) > minimumColumns ? Number(io.env.COLUMNS) - 1 : defaultWidth;
      io.stderr(`\r\u001B[2K${text.length > width ? `${text.slice(0, width - 1)}…` : text}`);
      showing = true;
    },
    progressDone: clear,
  };
}
