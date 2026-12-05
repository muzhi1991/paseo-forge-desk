import type {
  PluginServerContext,
  PluginHandlerContext,
} from "@getpaseo/plugin/server";
import * as api from "./shared/contracts.ts";
import { discover, resolveTarget } from "./server/config.ts";
import { connect } from "./server/providers.ts";
async function repository(t: api.Target) {
  return connect(await resolveTarget(t.connection, t.repo), t.repo);
}
async function directory(ctx: PluginHandlerContext, id: string) {
  const workspace = ctx.paseo.workspaces.ref(id);
  if (!workspace.directory) await workspace.refresh();
  return workspace.directory ?? undefined;
}
export default function contribute(server: PluginServerContext) {
  server.handle(api.targets, async (i, ctx) =>
    discover(i.workspaceId, await directory(ctx, i.workspaceId)),
  );
  server.handle(api.identity, async (i) => (await repository(i)).identity());
  server.handle(api.list, async (i) =>
    (await repository(i)).list(i.kind, i.state, i.page, i.q, i.milestone),
  );
  server.handle(api.detail, async (i) =>
    (await repository(i)).item(i.n, i.kind),
  );
  server.handle(api.timeline, async (i) =>
    (await repository(i)).timeline(i.n, i.page),
  );
  server.handle(api.milestones, async (i) =>
    (await repository(i)).milestones(i.page),
  );
  server.handle(api.assets, async (i) => (await repository(i)).assets(i.cid));
  server.handle(api.reviewNotes, async (i) =>
    (await repository(i)).reviewNotes(i.n, i.reviewId, i.page),
  );
  server.handle(api.files, async (i) =>
    (await repository(i)).files(i.n, i.page),
  );
  server.handle(api.diff, async (i) =>
    (await repository(i)).diff(i.n, i.path, i.previous, i.head),
  );
  server.handle(api.suggest, async (i) =>
    (await repository(i)).suggest(i.type, i.q),
  );
  server.handle(api.mutate, async (i, ctx) =>
    (await repository(i)).change(
      i.n,
      i.kind,
      i.command,
      i.command.op === "attach"
        ? await directory(ctx, i.workspaceId)
        : undefined,
    ),
  );
  return () => {};
}
