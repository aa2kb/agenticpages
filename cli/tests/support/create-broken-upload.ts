const HTTP_BAD_REQUEST = 400;

type BrokenUpload = { readonly fetch: typeof fetch; readonly uploads: readonly string[] };

/** A server that refuses to store one file; `uploads` lists every file that was sent to it. */
export function createBrokenUpload(serverFetch: typeof fetch, refusedFile: string): BrokenUpload {
  const uploads: string[] = [];
  return {
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (init?.method !== "PUT" || !url.includes("/files/")) return serverFetch(input, init);
      uploads.push(url);
      if (!url.includes(refusedFile)) return serverFetch(input, init);
      const error = { code: "bad_request", message: "broken" };
      return Response.json({ error }, { status: HTTP_BAD_REQUEST });
    },
    uploads,
  };
}
