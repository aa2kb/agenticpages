/** Retries, exit codes, quiet output, the progress line, ignore rules and shell completion. No server needed. */
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";

import { expect, it } from "vitest";

import { GLOBAL_FLAGS } from "../../src/args";
import { COMMANDS } from "../../src/commands";
import { completionScript } from "../../src/completion";

const has = (bin: string): boolean => spawnSync("sh", ["-c", `command -v ${bin}`]).status === 0;
const script = (shell: "bash" | "zsh" | "fish"): string =>
  completionScript(shell, COMMANDS, GLOBAL_FLAGS);

it("covers every command in every shell", () => {
  for (const shell of ["bash", "zsh", "fish"] as const) {
    const generated = script(shell);
    for (const c of COMMANDS) {
      expect(generated, `${shell}: ${c.path}`).toContain(c.path.split(" ").at(-1));
    }
  }
});

it("is valid bash and completes commands, subcommands and flags", () => {
  const dir = spawnSync("mktemp", ["-d"]).stdout.toString().trim();
  const file = join(dir, "c.bash");
  execFileSync("sh", ["-c", `cat > "${file}"`], { input: script("bash") });
  expect(spawnSync("bash", ["-n", file]).status).toBe(0);
  const complete = (words: string[]): string[] =>
    execFileSync("bash", [
      "-c",
      `source "$1"; COMP_WORDS=(${words.map((w) => `'${w}'`).join(" ")}); COMP_CWORD=${words.length - 1}; _agenticpages; printf '%s\\n' "\${COMPREPLY[@]}"`,
      "x",
      file,
    ])
      .toString()
      .trim()
      .split("\n")
      .filter(Boolean);
  expect(complete(["agenticpages", "si"])).toEqual(["sites"]);
  expect(complete(["ap", "sites", "cr"])).toEqual(["create"]);
  {
    const suggestions = complete(["agenticpages", "connect", "device", ""]);
    expect(suggestions).toHaveLength(2);
    expect(new Set(suggestions)).toEqual(new Set(["approve", "show"]));
  }
  expect(complete(["agenticpages", "sites", "create", "--sub"])).toEqual(["--subdomain"]);
  expect(complete(["agenticpages", "publish", "--dry"])).toEqual(["--dry-run"]);
  expect(complete(["agenticpages", "publish", "--no-act"])).toEqual(["--no-activate"]);
  // A flag's value is not taken for a command word.
  {
    const suggestions = complete(["agenticpages", "--api-url", "sites", "sites", "l"]);
    expect(suggestions).toHaveLength(2);
    expect(new Set(suggestions)).toEqual(new Set(["links", "list"]));
  }
  // After a flag that takes a value, nothing is offered.
  expect(complete(["agenticpages", "publish", "./dist", "--site", ""])).toEqual([]);
});

it.skipIf(!has("zsh"))("is valid zsh and registers for both names", () => {
  const dir = spawnSync("mktemp", ["-d"]).stdout.toString().trim();
  const file = join(dir, "_agenticpages");
  execFileSync("sh", ["-c", `cat > "${file}"`], { input: script("zsh") });
  expect(spawnSync("zsh", ["-n", file]).status).toBe(0);
  const out = execFileSync("env", [
    `ZDOTDIR=${dir}`,
    `HOME=${dir}`,
    "zsh",
    "-f",
    "-c",
    `autoload -U compinit; compinit -D -u; source "$1"; print -r -- "$_comps[agenticpages] $_comps[ap]"`,
    "x",
    file,
  ])
    .toString()
    .trim();
  expect(out).toBe("_agenticpages _agenticpages");
});

it.skipIf(!has("fish"))("is valid fish", () => {
  const res = spawnSync("fish", ["--no-execute"], { input: script("fish") });
  expect(res.status).toBe(0);
});
