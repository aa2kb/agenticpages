/**
 * The command table. One entry per CLI command; `path` equals the `cli` string of the API operations it covers.
 * `backend/tests/ops.test.ts` checks that every operation is reachable from here.
 */

import { login, logout, skill, status, whoami } from "./account";
import { GLOBAL_FLAGS } from "./args";
import { appsCommands } from "./commands/apps";
import { connectCommands } from "./commands/connect";
import { domainsCommands } from "./commands/domains";
import { filesCommands } from "./commands/files";
import { keysCommands } from "./commands/keys";
import { publishCommands } from "./commands/publish";
import { sharesCommands } from "./commands/shares";
import { siteAccessCommands } from "./commands/site-access";
import { siteCreationCommands } from "./commands/site-creation";
import { siteSettingsCommands } from "./commands/site-settings";
import { usersCommands } from "./commands/users";
import { versionsCommands } from "./commands/versions";
import { viewersCommands } from "./commands/viewers";
import { weeklyAnalyticsCommands } from "./commands/weekly-analytics";
import { SHELLS, completionScript } from "./completion";
import { doctor } from "./doctor";
import { TEAM_COMMANDS } from "./teams";
import { UsageError } from "./types";
import type { Command } from "./types";

export const COMMANDS: Command[] = [
  // --- account ---
  {
    path: "login",
    summary: "Sign in and save an API key on this machine.",
    ops: ["startDeviceConnect", "pollDeviceConnect", "getMe"],
    args: [],
    flags: [
      {
        name: "key",
        type: "string",
        value: "<key>",
        description: "Save an existing API key (ap_...) instead of starting the browser flow.",
      },
      {
        name: "open",
        type: "boolean",
        negatable: true,
        description:
          "Open the approval page in your browser. On by default; --no-open only prints the link.",
      },
    ],
    examples: [
      "agenticpages login",
      "agenticpages login --no-open",
      "agenticpages login --key ap_xxxxxxxx",
    ],
    run: login,
  },
  {
    path: "logout",
    summary: "Forget the saved API key on this machine.",
    ops: [],
    composite: true,
    args: [],
    flags: [],
    examples: ["agenticpages logout"],
    run: logout,
  },
  {
    path: "whoami",
    summary: "Show the account the CLI is signed in as.",
    ops: ["getMe"],
    args: [],
    flags: [],
    examples: ["agenticpages whoami", "agenticpages whoami --json"],
    run: whoami,
  },
  {
    path: "status",
    summary: "Check that the API is up and whether you are signed in.",
    ops: [],
    composite: true,
    args: [],
    flags: [],
    examples: ["agenticpages status"],
    run: status,
  },
  {
    path: "doctor",
    summary:
      "Check your setup: Node.js version, API address, API key and clock. Exits 1 when a check fails.",
    ops: ["getMe"],
    composite: true,
    args: [],
    flags: [],
    examples: [
      "agenticpages doctor",
      "agenticpages doctor --json",
      "agenticpages doctor --api-url http://localhost:5173",
    ],
    run: doctor,
  },
  {
    path: "completion",
    summary: "Print the shell completion script for bash, zsh or fish.",
    ops: [],
    composite: true,
    args: [{ name: "shell", required: true, description: "bash, zsh or fish." }],
    flags: [],
    examples: [
      'agenticpages completion bash   # add  eval "$(agenticpages completion bash)"  to ~/.bashrc',
      "agenticpages completion zsh    # add  source <(agenticpages completion zsh)  to ~/.zshrc, after compinit",
      "agenticpages completion fish   # add  agenticpages completion fish | source  to ~/.config/fish/config.fish",
    ],
    run(ctx) {
      const name = ctx.arg("shell");
      const shell = SHELLS.find((candidate) => candidate === name);
      if (shell === undefined) {
        throw new UsageError(`<shell> must be bash, zsh or fish (got "${name}")`);
      }
      const script = completionScript(shell, COMMANDS, GLOBAL_FLAGS);
      ctx.out.data(
        { shell, script },
        () => script,
        () => script,
      );
      return Promise.resolve();
    },
  },
  {
    path: "skill",
    summary: "Print the agent skill (SKILL.md) that teaches an AI agent to use AgenticPages.",
    ops: [],
    composite: true,
    args: [],
    flags: [],
    examples: ["agenticpages skill", "agenticpages skill > SKILL.md"],
    run: skill,
  },
  ...siteCreationCommands,
  ...siteSettingsCommands,
  ...siteAccessCommands,
  ...sharesCommands,
  ...viewersCommands,
  ...versionsCommands,
  ...filesCommands,
  ...publishCommands,
  ...domainsCommands,
  ...weeklyAnalyticsCommands,
  ...keysCommands,
  ...connectCommands,
  ...appsCommands,
  ...usersCommands,
  ...TEAM_COMMANDS,
];
