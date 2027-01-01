import { findPublicName } from "../check/find-public-name.ts";
import { findWrongCommits } from "./find-wrong-commits.ts";
import { readPublishedMain } from "./read-published-main.ts";
import { repairCommand } from "./repair-command.ts";

/** What Git tells the pre-push hook. */
type Push = {
  readonly address: string;
  /** A line for each branch or tag: its name and commit here, and its name and commit on GitHub. */
  readonly refs: string;
  readonly root: string;
};

const advice =
  "Nothing was pushed. Switch to the branch with these commits, run this, and push again. The commits get new IDs:";

/** The first name can be any text that Git understands, with spaces in it. */
const pushedCommit = / (?<commit>\w+) \S+ \w+$/u;

/** Lists the commits to push. A branch that is deleted has only zeros. */
function listCommits(refs: string): readonly string[] {
  const lines = refs.split("\n").filter((line) => line !== "");
  const commits = lines.map((line) => pushedCommit.exec(line)?.groups?.commit ?? line);
  return [...new Set(commits)].filter((commit) => !/^0+$/u.test(commit));
}

/** Refuses to push new commits to a public repository under another name than ours. */
export async function refuseWrongPush({ address, refs, root }: Push): Promise<void> {
  const commits = listCommits(refs);
  if (commits.length === 0 || findPublicName(address) === undefined) return;
  const published = await readPublishedMain(root, address);
  const faults = await findWrongCommits({ commits, published, root });
  if (faults !== undefined) throw new Error(`${faults}\n${advice}\n  ${repairCommand}`);
}
