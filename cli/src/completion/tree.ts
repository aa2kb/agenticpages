import type { Command } from "../types";

export type Node = {
  path: string;
  children: { word: string; summary: string }[];
  leaf: Command | null;
};

/** Every command path and every group prefix (`sites`, `connect device`), with the words that can follow it. */
export function tree(commands: Command[]): Map<string, Node> {
  const nodes = new Map<string, Node>();
  const node = (path: string): Node => {
    let entry = nodes.get(path);
    if (!entry) nodes.set(path, (entry = { path, children: [], leaf: null }));
    return entry;
  };
  node("");
  for (const command of commands) {
    const words = command.path.split(" ");
    for (const [i, word] of words.entries()) {
      const parent = node(words.slice(0, i).join(" "));

      const isLast = i === words.length - 1;
      if (!parent.children.some((ch) => ch.word === word)) {
        parent.children.push({
          word,
          summary: isLast ? command.summary : `${words.slice(0, i + 1).join(" ")} commands`,
        });
      }
      if (isLast) node(command.path).leaf = command;
      else node(words.slice(0, i + 1).join(" "));
    }
  }
  return nodes;
}
