/** Encode a name for `filename*` (RFC 5987), which allows fewer characters than a URL part. */
const encodeName = (name: string): string =>
  encodeURIComponent(name).replaceAll(
    /['()*]/g,
    (c) => `%${(c.codePointAt(0) ?? 0).toString(16).toUpperCase()}`,
  );

/** The header value that shows a file in place and keeps its name, also when it is not plain ASCII. */
export function inlineDisposition(name: string): string {
  const ascii = name.replaceAll(/[^ -~]|["%\\]/gu, "_");
  const plain = `inline; filename="${ascii}"`;
  return ascii === name ? plain : `${plain}; filename*=UTF-8''${encodeName(name)}`;
}
