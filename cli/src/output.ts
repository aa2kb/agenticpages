import type { Io, Out, Style } from "./types";

const wrap = (open: number, close: number) => (s: string) => `\u001B[${open}m${s}\u001B[${close}m`;
const plain = (s: string) => s;

export function makeStyle(color: boolean): Style {
  if (!color) {
    return { bold: plain, dim: plain, red: plain, green: plain, yellow: plain, cyan: plain };
  }
  return {
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    red: wrap(31, 39),
    green: wrap(32, 39),
    yellow: wrap(33, 39),
    cyan: wrap(36, 39),
  };
}

export function colorEnabled(io: Io, noColorFlag: boolean): boolean {
  if (noColorFlag) return false;
  if (io.env.NO_COLOR !== undefined && io.env.NO_COLOR !== "") return false;
  if (io.env.TERM === "dumb") return false;
  return io.stdoutTTY;
}

export function makeOut(io: Io, opts: { json: boolean; color: boolean; quiet?: boolean }): Out {
  const quiet = Boolean(opts.quiet);
  const live = io.stderrTTY && !quiet;
  let showing = false;
  let last = 0;
  const clear = () => {
    if (showing) io.stderr("\r\u001B[2K");
    showing = false;
  };
  return {
    json: opts.json,
    quiet,
    style: makeStyle(opts.color),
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
      const t = io.now();
      if (showing && t - last < 80) return;
      last = t;
      const width = Number(io.env.COLUMNS) > 20 ? Number(io.env.COLUMNS) - 1 : 79;
      io.stderr(`\r\u001B[2K${text.length > width ? `${text.slice(0, width - 1)}…` : text}`);
      showing = true;
    },
    progressDone: clear,
  };
}

// oxlint-disable-next-line no-control-regex -- strips the colour codes this file adds
const ANSI = /\u001B\[[0-9;]*m/g;
const width = (s: string) => s.replaceAll(ANSI, "").length;

/** Left-aligned columns separated by two spaces. */
export function table(headers: string[], rows: string[][], style: Style): string {
  const widths = headers.map((h, i) => Math.max(width(h), ...rows.map((r) => width(r[i] ?? ""))));
  const line = (cells: string[]) =>
    cells
      .map((c, i) => (i === cells.length - 1 ? c : c + " ".repeat(widths[i]! - width(c))))
      .join("  ")
      .replace(/\s+$/, "");
  return [style.dim(line(headers)), ...rows.map(line)].join("\n");
}

/** `label:  value` lines with aligned values. */
export function details(
  pairs: [string, string | number | boolean | null | undefined][],
  style: Style,
): string {
  const shown = pairs.filter(([, v]) => v !== undefined);
  const w = Math.max(0, ...shown.map(([k]) => k.length));
  return shown
    .map(([k, v]) => `${style.dim(`${k}:`.padEnd(w + 1))} ${v === null ? "-" : String(v)}`)
    .join("\n");
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

export function when(iso: string | null | undefined): string {
  if (!iso) return "-";
  return iso.slice(0, 16).replace("T", " ");
}

export function pageLine(
  page: { total: number; page: number; limit: number; pages: number } | undefined,
  style: Style,
): string {
  if (!page) return "";
  return style.dim(
    `Page ${page.page} of ${page.pages} (${page.total} in total). Use --page and --limit to move.`,
  );
}
