import type { Command } from "../types";

const ACCOUNT: ReadonlySet<string> = new Set([
  "login",
  "logout",
  "whoami",
  "status",
  "doctor",
  "completion",
  "skill",
  "keys",
  "connect",
]);
const ADMIN: ReadonlySet<string> = new Set(["apps", "users"]);
const WORKSPACES: ReadonlySet<string> = new Set(["workspaces", "members", "activity"]);
const BROWSE: ReadonlySet<string> = new Set(["pages", "dashboard", "drives", "folders", "stars"]);

/** Which reference page documents a command. */
export function pageOf(cmd: Command): string {
  const [first = ""] = cmd.path.split(" ");
  if (ACCOUNT.has(first)) return "account";
  if (ADMIN.has(first)) return "admin";
  if (WORKSPACES.has(first)) return "workspaces";
  if (BROWSE.has(first)) return "folders";
  if (cmd.path === "sites access" || ["shares", "viewers"].includes(first)) return "access";
  if (["sites stats", "sites devices"].includes(cmd.path)) return "analytics";
  if (first === "files") return "publish";
  return first;
}
