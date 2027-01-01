import { describe, expect, it } from "vitest";

import { GLOBAL_FLAGS, bindArgs, parseArgv, splitCommand } from "../../src/args";
import { COMMANDS } from "../../src/commands";
import type { FlagSpec } from "../../src/types";
import { UsageError } from "../../src/types";

const paths = COMMANDS.map((c) => c.path);
describe("splitCommand", () => {
  it("matches the longest command path and leaves the rest", () => {
    expect(splitCommand(["sites", "get", "st_1", "--json"], paths)).toEqual({
      words: ["sites", "get"],
      rest: ["st_1", "--json"],
    });
    expect(splitCommand(["connect", "device", "approve", "BCDF-GH23"], paths)).toEqual({
      words: ["connect", "device", "approve"],
      rest: ["BCDF-GH23"],
    });
  });
  it("lets global flags come first, including ones that take a value", () => {
    expect(splitCommand(["--api-url", "http://localhost:5173", "--json", "whoami"], paths)).toEqual(
      { words: ["whoami"], rest: ["--api-url", "http://localhost:5173", "--json"] },
    );
  });
  it("stops at the first word that is not part of a command", () => {
    expect(splitCommand(["publish", "sites"], paths)).toEqual({
      words: ["publish"],
      rest: ["sites"],
    });
    expect(splitCommand(["nope"], paths)).toEqual({ words: [], rest: ["nope"] });
  });
});

describe("parseArgv", () => {
  const specs: FlagSpec[] = [
    { name: "name", type: "string", description: "" },
    { name: "limit", type: "number", description: "" },
    { name: "analytics", type: "boolean", negatable: true, description: "" },
    ...GLOBAL_FLAGS,
  ];
  it("reads values, numbers, switches, negations and aliases", () => {
    const parsed = parseArgv(
      ["a", "--name", "My site", "--limit=5", "--no-analytics", "-y", "b"],
      specs,
    );
    expect(parsed).toEqual({
      positionals: ["a", "b"],
      flags: { name: "My site", limit: 5, analytics: false, yes: true },
    });
  });
  it("treats everything after -- as positionals", () => {
    expect(parseArgv(["--", "--name"], specs).positionals).toEqual(["--name"]);
  });
  it("rejects unknown flags, missing values and bad numbers as usage errors", () => {
    expect(() => parseArgv(["--nope"], specs)).toThrow(UsageError);
    expect(() => parseArgv(["--name"], specs)).toThrow(/needs a value/);
    expect(() => parseArgv(["--name", "--json"], specs)).toThrow(/needs a value/);
    expect(() => parseArgv(["--limit", "ten"], specs)).toThrow(/needs a number/);
    expect(() => parseArgv(["--no-name"], specs)).toThrow(/Unknown option/);
    expect(() => parseArgv(["--json=maybe"], specs)).toThrow(/takes no value/);
  });
  it("accepts negative numbers as values, not flags", () => {
    expect(parseArgv(["-5"], specs).positionals).toEqual(["-5"]);
  });
});

describe("bindArgs", () => {
  it("binds required, optional and variadic arguments", () => {
    const specs = [
      { name: "site", required: true, description: "" },
      { name: "version", required: true, description: "" },
      { name: "paths", required: true, variadic: true, description: "" },
    ];
    expect(bindArgs(specs, ["s", "1", "a", "b"], "")).toEqual({
      site: "s",
      version: "1",
      paths: ["a", "b"],
    });
    expect(() => bindArgs(specs, ["s", "1"], "")).toThrow(/Missing <paths...>/);
    expect(bindArgs([{ name: "name", description: "" }], [], "")).toEqual({});
    expect(() => bindArgs([], ["extra"], "")).toThrow(/Unexpected argument/);
  });
});
