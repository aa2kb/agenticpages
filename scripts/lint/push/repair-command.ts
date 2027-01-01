import { publicIdentity } from "../check/public-identity.ts";

const { email, name } = publicIdentity;
const names = ["AUTHOR", "COMMITTER"]
  .map((role) => `GIT_${role}_NAME=${name} GIT_${role}_EMAIL=${email}`)
  .join(" ");

/** Changes only the names and the co-authors: the files, texts and dates stay the same. */
export const repairCommand = `git fetch origin main && FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f --env-filter 'export ${names}' --msg-filter "grep -vi '^co-authored-by:'" origin/main..HEAD`;
