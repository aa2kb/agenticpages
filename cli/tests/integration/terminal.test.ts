import { describe, expect, it } from "vitest";

import { bytes, details, makeStyle, table, makeOut } from "../../src/output";
import type { Io } from "../../src/types";

const plain = makeStyle({ color: false });
describe("tables and details", () => {
  it("aligns table columns and trims trailing spaces", () => {
    expect(
      table(
        ["ID", "NAME"],
        [
          ["st_1", "a"],
          ["st_22", "bb"],
        ],
        plain,
      ),
    ).toBe("ID     NAME\nst_1   a\nst_22  bb");
  });
  it("prints details with aligned labels and dashes for empty values", () => {
    expect(
      details(
        [
          ["id", "x"],
          ["description", null],
          ["skip", undefined],
        ],
        plain,
      ),
    ).toBe("id:          x\ndescription: -");
  });
  it("formats sizes", () => {
    expect([bytes(10), bytes(2048), bytes(5 * 1024 * 1024)]).toEqual(["10 B", "2.0 KB", "5.0 MB"]);
  });
});

describe("output", () => {
  function io(over: Partial<Pick<Io, "stderrTTY">> = {}): {
    io: Parameters<typeof makeOut>[0];
    out: string[];
    err: string[];
  } {
    const out: string[] = [];
    const err: string[] = [];
    let t = 0;
    const base = {
      env: {},
      stdout: (s: string) => void out.push(s),
      stderr: (s: string) => void err.push(s),
      stderrTTY: true,
      now: () => (t += 50),
      ...over,
    };
    return { io: base, out, err };
  }

  it("prints only the brief value with --quiet, and nothing for plain actions", () => {
    const capture = io();
    const output = makeOut(capture.io, { json: false, color: false, quiet: true });
    output.info("status line");
    output.data(
      { id: "st_1" },
      () => "Created st_1",
      () => "st_1",
    );
    output.data({}, () => "Done.");
    expect(capture.out).toEqual(["st_1\n"]);
    expect(capture.err).toEqual([]);
  });

  it("draws the progress line on a terminal only, throttled, and clears it before results", () => {
    const capture = io();
    const output = makeOut(capture.io, { json: false, color: false });
    output.progress("1/3");
    output.progress("2/3"); // 50 ms later: skipped
    output.progress("3/3"); // 100 ms after the first: drawn
    output.data({}, () => "done");
    expect(capture.err).toEqual(["\r\u001B[2K1/3", "\r\u001B[2K3/3", "\r\u001B[2K"]);
    expect(capture.out).toEqual(["done\n"]);

    const piped = io({ stderrTTY: false });
    makeOut(piped.io, { json: false, color: false }).progress("1/3");
    expect(piped.err).toEqual([]);
  });
});
it("aligns colored values without counting ANSI formatting bytes", () => {
  const color = makeStyle({ color: true });
  const rows = table(
    ["NAME", "SIZE"],
    [
      [color.bold("a"), "12"],
      ["plain", "3"],
    ],
    color,
  );
  expect(rows.split("\n").slice(1)).toEqual([`${color.bold("a")}      12`, "plain  3"]);
});
