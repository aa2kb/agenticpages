import { notFound } from "../helpers/errors";

/** Parse the numeric version in a direct upload URL. */

export const versionNumber = (raw: string | undefined): number => {
  const parsedVersion = Number(raw);
  if (!Number.isInteger(parsedVersion) || parsedVersion < 0) {
    throw notFound("Version doesn't exist");
  }
  return parsedVersion;
};
