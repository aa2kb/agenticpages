import { teamReplies } from "../replies/team";
import type { Command } from "../types";
import { enc } from "./workspace-options";

export const starsCommands: Command[] = [
  {
    path: "stars add",
    summary: "Star a page or folder.",
    ops: ["addStar"],
    args: [
      { name: "item", required: true, description: "Page id (st_...) or folder id (fd_...)." },
    ],
    flags: [],
    examples: [
      "agenticpages stars add st_a1b2c3d4e5f6g7h8",
      "agenticpages stars add fd_a1b2c3d4e5f6g7h8",
    ],
    async run(ctx) {
      const id = ctx.arg("item");
      const res = await ctx.api.request("PUT", "/api/stars", {
        check: teamReplies.acknowledgement,
        json: { type: id.startsWith("fd_") ? "folder" : "page", id },
      });
      ctx.out.data(res, () => "Starred.");
    },
  },
  {
    path: "stars remove",
    summary: "Unstar a page or folder.",
    ops: ["removeStar"],
    args: [
      { name: "item", required: true, description: "Page id (st_...) or folder id (fd_...)." },
    ],
    flags: [],
    examples: ["agenticpages stars remove st_a1b2c3d4e5f6g7h8"],
    async run(ctx) {
      const id = ctx.arg("item");
      const res = await ctx.api.request(
        "DELETE",
        `/api/stars/${id.startsWith("fd_") ? "folder" : "page"}/${enc(id)}`,
        { check: teamReplies.acknowledgement },
      );
      ctx.out.data(res, () => "Unstarred.");
    },
  },
];
