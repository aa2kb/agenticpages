import { isPublicRepository } from "./is-public-repository.ts";
import { publicIdentity } from "./public-identity.ts";
import { runCommand } from "./run-command.ts";

const { command, signature: ours } = publicIdentity;
/** A fork has another owner, so its commits keep the name of the person who made them. */
const ownAddress = /[/:]aa2kb\/(?<name>[^/]+?)(?:\.git)?\/?$/iu;
const time = / \d+ [+-]\d{4}$/u;
const keptAuthor =
  "The author comes from the command: leave out --author, and add --reset-author to --amend.";

async function runGit(root: string, args: readonly string[]): Promise<string> {
  const { errors, output } = await runCommand({ args, folder: root, program: "git" });
  return output.trim() || errors.trim();
}

/** Reads who Git would name in the next commit, or why it can't name anyone. */
async function readSignature(root: string, role: "AUTHOR" | "COMMITTER"): Promise<string> {
  const signature = await runGit(root, ["var", `GIT_${role}_IDENT`]);
  return signature.replace(time, "");
}

/** Refuses a commit in a public repository that would show another name than ours. */
export async function refuseWrongIdentity(root: string): Promise<void> {
  const address = await runGit(root, ["ls-remote", "--get-url", "origin"]);
  const name = ownAddress.exec(address)?.groups?.name?.toLowerCase() ?? "";
  if (!isPublicRepository(name)) return;
  const author = await readSignature(root, "AUTHOR");
  const committer = await readSignature(root, "COMMITTER");
  if (author === ours && committer === ours) return;
  const repair = committer === ours ? keptAuthor : `Run this here: ${command}`;
  throw new Error(
    `${name} is public, so its commits must be from ${ours}.\n  Author now: ${author}\n  Committer now: ${committer}\n${repair}\nThen commit again.`,
  );
}
