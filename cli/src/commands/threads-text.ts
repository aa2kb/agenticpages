import { when } from "../output";
import type { Result } from "../replies/check";
import type { discussionReplies } from "../replies/discussion";
import type { Ctx } from "../types";
import { who } from "./person-name";

type Thread = Result<typeof discussionReplies.threadDetail>["thread"];
const threadPlace = ({ id, path, version }: Thread): string =>
  [id, typeof version === "number" ? `v${version}` : "", path ?? ""].filter(Boolean).join("  ");

/** Comment threads with their replies, as text. */
export const threadsText = (threads: Thread[], ctx: Ctx): string =>
  threads
    .map((t) =>
      [
        `${ctx.out.style.bold(who(t.author))}${t.internal ? " [internal]" : ""}${t.resolved ? " [resolved]" : ""} ${ctx.out.style.dim(`${when(t.createdAt)}  ${threadPlace(t)}`)}`,
        `  ${t.body}`,
        ...t.replies.map(
          (r) => `    ↳ ${who(r.author)}: ${r.body} ${ctx.out.style.dim(when(r.createdAt))}`,
        ),
      ].join("\n"),
    )
    .join("\n\n");
