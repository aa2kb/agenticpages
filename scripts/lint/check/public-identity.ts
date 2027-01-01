const name = "aa2kb";
const email = "5059604+aa2kb@users.noreply.github.com";

/** The only author and committer of our public repositories, and the command that sets it. */
export const publicIdentity = {
  command: `git config user.name ${name} && git config user.email ${email}`,
  email,
  name,
  /** As Git writes it in a commit. */
  signature: `${name} <${email}>`,
} as const;
