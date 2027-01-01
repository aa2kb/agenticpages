import { GLOBAL_FLAGS } from "../args";
import { COMMANDS } from "../commands";
import type { Command, Style } from "../types";
import { columns } from "./columns";
import { flagLabel } from "./flag-label";
import { BIN, VERSION } from "./identity";

const GROUP_TITLES: Record<string, string> = {
  login: "Account",
  logout: "Account",
  whoami: "Account",
  status: "Account",
  skill: "Account",
  keys: "Account",
  connect: "Account",
  doctor: "Account",
  completion: "Account",
  workspaces: "Workspaces",
  members: "Workspaces",
  activity: "Workspaces",
  pages: "Browse and folders",
  dashboard: "Browse and folders",
  folders: "Browse and folders",
  stars: "Browse and folders",
  publish: "Publish",
  sites: "Pages",
  shares: "Pages",
  viewers: "Pages",
  versions: "Versions and files",
  files: "Versions and files",
  comments: "Comments",
  domains: "Domains",
  analytics: "Analytics",
  visitors: "Visitors",
  apps: "Admin",
  users: "Admin",
};
/** Group commands for the main help screen or a single subcommand menu. */
export function mainHelp(style: Style, only?: string): string {
  const groups = new Map<string, Command[]>();
  for (const c of COMMANDS) {
    const [first = ""] = c.path.split(" ");
    if (only && first !== only) continue;
    const title = GROUP_TITLES[first] ?? "Other";
    groups.set(title, [...(groups.get(title) ?? []), c]);
  }
  const parts = [
    only
      ? `${BIN} ${only}: commands`
      : `AgenticPages CLI ${VERSION}. Publish and share AI-made pages with your team. Alias: ap.`,
    "",
    `${style.dim("Usage:")} ${BIN} <command> [arguments] [options]`,
  ];
  for (const [title, cmds] of groups) {
    parts.push(
      "",
      style.dim(`${title}:`),
      columns(
        cmds.map((c) => [c.path, c.summary]),
        style,
      ),
    );
  }
  parts.push(
    "",
    style.dim("Global options:"),
    columns(
      GLOBAL_FLAGS.map((f) => [flagLabel(f), f.description]),
      style,
    ),
    "",
    `Run \`${BIN} <command> --help\` for a command's options and examples.`,
    "Exit codes: 0 ok, 1 error, 2 wrong usage, 3 not signed in or not allowed, 4 not found.",
    "Docs: https://agenticpages.dev/docs  API: https://agenticpages.dev/docs/api-reference",
  );
  return parts.join("\n");
}
