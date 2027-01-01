const maxLabel = 70;
/** First sentence, without markdown backticks, short enough for a completion menu. */
export const short = (text: string): string => {
  const [sentence = ""] = text.replaceAll("`", "").split(/(?<=\.)\s/);
  const first = sentence.replace(/\.$/, "");
  return first.length > maxLabel ? `${first.slice(0, maxLabel - 1)}…` : first;
};
