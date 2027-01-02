import { CliError } from "./types";

const NOT_FOUND = 404;

/**
 * The names that a page reference can mean. A link starts with the page (`q3-review.agenticpages.dev`) or with its
 * workspace (`acme.agenticpages.dev/q3-review`). A page and a workspace never share a name.
 */
function pageNames(reference: string): readonly [string, string | undefined] {
  const address = reference
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//u, "");
  const [host = "", name = ""] = address.split(/[/?#]/u);
  const [first = ""] = host.split(".");
  const isInWorkspace = host.includes(".") && /^[a-z0-9-]+$/u.test(name);
  return [first, isInWorkspace ? name : undefined];
}

/** Sends a request for the page that an id, a name or a link means. Nothing happens for a name without a page. */
export async function atPage<Answer>(
  reference: string,
  send: (page: string) => Promise<Answer>,
): Promise<Answer> {
  const [first, second] = pageNames(reference);
  try {
    return await send(encodeURIComponent(first));
  } catch (error) {
    const isMissing = error instanceof CliError && error.status === NOT_FOUND;
    if (!isMissing || second === undefined) throw error;
  }
  return send(encodeURIComponent(second));
}
