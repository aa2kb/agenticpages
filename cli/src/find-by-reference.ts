import { CliError } from "./types";

/** What a lookup needs to know about a site. */
export type Place = {
  readonly id: string;
  readonly name: string;
  readonly subdomain: string;
  readonly url: string;
  readonly viewerUrl?: string | undefined;
};
/** Reads one page of a list, from page 1. */
export type ReadList<P extends Place> = (
  page: number,
) => Promise<{ readonly items: readonly P[]; readonly pages: number }>;

const MAX_PAGES = 20;

const withoutScheme = (address: string): string => address.replace(/^https?:\/\//iu, "");

/** True when the reference is the id or the address of this place: its label, its host or a link into it. */
function hasAddress({ id, subdomain, url, viewerUrl }: Place, address: string): boolean {
  const isLink = address.includes("/");
  const roots = [url, viewerUrl ?? ""]
    .map((root) => withoutScheme(root))
    .filter((root) => root !== "");
  if (!isLink && (id === address || subdomain === address.toLowerCase())) return true;
  return roots.some((root) =>
    isLink ? address === root || address.startsWith(`${root}/`) : root === address.toLowerCase(),
  );
}

/** The only place with this name. An address is unique, but a name is not. */
function onlyPlace<P extends Place>(named: readonly P[], name: string): P | null {
  const [place = null, ...others] = named;
  if (others.length === 0) return place;
  const ids = named.map(({ id, subdomain }) => `${id} (${subdomain})`).join(", ");
  throw new CliError(`"${name}" is the name of more than one page: ${ids}`, {
    code: "ambiguous_name",
    status: 409,
    hint: "Use one of these ids, or the address in brackets.",
  });
}

/**
 * Reads the lists in order, page by page, and stops when the reader has what it needs.
 * @yields {P} Each place of each list.
 */
async function* readPlaces<P extends Place>(lists: readonly ReadList<P>[]): AsyncGenerator<P> {
  for (const readList of lists) {
    let last = 1;
    for (let page = 1; page <= Math.min(last, MAX_PAGES); page++) {
      const { items, pages } = await readList(page);
      last = pages;
      yield* items;
    }
  }
}

/**
 * Finds the place that a reference means: first by id or address (`my-site`,
 * `acme.agenticpages.dev/my-site`), then by name. Stops with the matching ids when several have the name.
 */
export async function findByReference<P extends Place>(
  reference: string,
  lists: readonly ReadList<P>[],
): Promise<P | null> {
  const [address = ""] = withoutScheme(reference.trim()).split(/[?#]/u, 1);
  const name = reference.trim().toLowerCase();
  const named = new Map<string, P>();
  for await (const place of readPlaces(lists)) {
    if (hasAddress(place, address)) return place;
    if (place.name.toLowerCase() === name) named.set(place.id, place);
  }
  return onlyPlace([...named.values()], reference);
}
