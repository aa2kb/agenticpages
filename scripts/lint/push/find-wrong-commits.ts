import { publicIdentity } from "../check/public-identity.ts";
import { runCommand } from "../check/run-command.ts";

/** The commits to check with everything before them, up to the main branch on GitHub. */
type Range = {
  readonly commits: readonly string[];
  readonly published: string;
  readonly root: string;
};

const { signature } = publicIdentity;
const coAuthor = /^co-authored-by:/iu;
const options = ["-z", "--no-show-signature", "--format=%h%n%an <%ae>%n%cn <%ce>%n%B"];

function describeCommit(text: string): readonly string[] {
  const [commit = "", author = "", committer = "", ...message] = text.split("\n");
  return [
    ...(author === signature ? [] : [`  ${commit} has the author ${author}`]),
    ...(committer === signature ? [] : [`  ${commit} has the committer ${committer}`]),
    ...(message.some((line) => coAuthor.test(line))
      ? [`  ${commit} has a Co-authored-by line`]
      : []),
  ];
}

/** Describes the commits with a wrong name that are not on GitHub's main yet, if there are any. */
export async function findWrongCommits(range: Range): Promise<string | undefined> {
  const { commits, published, root } = range;
  const args = ["log", ...options, ...commits, "--not", published, "--"];
  const { errors, exitCode, output } = await runCommand({ args, folder: root, program: "git" });
  if (exitCode !== 0) throw new Error(`The names on the commits cannot be read. ${errors}`);
  const faults = output
    .split("\0")
    .filter((text) => text !== "")
    .flatMap((text) => describeCommit(text));
  if (faults.length === 0) return undefined;
  const reason = `These commits are not on GitHub's main yet, and must be from ${signature} alone.`;
  return [reason, ...faults].join("\n");
}
