import { isPublicRepository } from "./is-public-repository.ts";

/** A fork has another owner, so its commits keep the name of the person who made them. */
const ownAddress = /[/:]aa2kb\/(?<name>[^/]+?)(?:\.git)?\/?$/iu;

/** Names the public repository of ours at an address, or nothing for any other address. */
export function findPublicName(address: string): string | undefined {
  const name = ownAddress.exec(address)?.groups?.name?.toLowerCase();
  return name !== undefined && isPublicRepository(name) ? name : undefined;
}
