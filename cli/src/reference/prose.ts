/** Text outside code spans: escape `<`, `>`, `{` and `}` so MDX doesn't read them as JSX or expressions. */
export function prose(text: string): string {
  return text
    .split(/(`[^`]*`)/)
    .map((part, i) => (i % 2 ? part : part.replaceAll(/[<>{}]/g, String.raw`\$&`)))
    .join("");
}
