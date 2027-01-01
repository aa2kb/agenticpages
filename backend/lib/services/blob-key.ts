/** R2 key of a file's bytes. Content-addressed, shared by every version of the site that has the same file. */
export const blobKey = (siteId: string, sha256: string): string => `s/${siteId}/${sha256}`;
