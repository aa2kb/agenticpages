import { table } from "../output";
import { directoryReplies } from "../replies/directory";
import type { Command } from "../types";
import { who } from "./person-name";
import { ws } from "./workspace-id";
import { enc, wsFlag } from "./workspace-options";

export const drivesCommands: Command[] = [
  {
    path: "drives list",
    summary:
      "List drives and your role. Your Personal Drive appears first. Workspace owners and admins can read other members’ Personal Drives and private pages.",
    ops: ["listDrives"],
    args: [],
    flags: [
      wsFlag,
      { name: "page", type: "number", value: "<n>", description: "Page number." },
      { name: "limit", type: "number", value: "<n>", description: "Rows per page." },
    ],
    examples: [
      "agenticpages drives list",
      "agenticpages drives list --workspace ws_a1b2c3d4e5f6g7h8 --json",
    ],
    async run(ctx) {
      const data = await ctx.api.request("GET", `/api/workspaces/${ws(ctx)}/drives`, {
        check: directoryReplies.drivesList,
        query: { page: ctx.num("page"), limit: ctx.num("limit") },
      });
      ctx.out.data(
        data,
        () =>
          table(
            ["ID", "DRIVE", "ROLE", "OWNER", "MEMBERS"],
            data.drives.map((drive) => [
              drive.id,
              drive.name,
              drive.role,
              drive.owner ? who(drive.owner) : "-",
              drive.owner ? String(drive.memberCount) : "-",
            ]),
            ctx.out.style,
          ),
        () => data.drives.map((d) => d.id).join("\n"),
      );
    },
  },
  {
    path: "drives join",
    summary: "Join an open shared drive as an editor. Personal drives cannot be joined.",
    ops: ["joinDrive"],
    args: [{ name: "drive", required: true, description: "Drive ID." }],
    flags: [wsFlag],
    examples: ["agenticpages drives join dr_fd_example"],
    async run(ctx) {
      const data = await ctx.api.request(
        "POST",
        `/api/workspaces/${ws(ctx)}/drives/${enc(ctx.arg("drive"))}/join`,
        { check: directoryReplies.drivesJoin },
      );
      ctx.out.data(
        data,
        () => "Joined drive.",
        () => ctx.arg("drive"),
      );
    },
  },
];
