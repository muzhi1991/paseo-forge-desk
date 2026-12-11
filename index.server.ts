import type {
  PluginServerContext,
  PluginHandlerContext,
} from "@getpaseo/plugin/server";
import * as api from "./shared/contracts.ts";
import {
  deleteConnection,
  listConnections,
  verifyConnection,
} from "./shared/connectionSettings.ts";
import {
  discover,
  searchRepositories,
  resolveTarget,
  connectionList,
  checkConnection,
  removeConnection,
} from "./server/config.ts";
import { connect } from "./server/providers.ts";
async function repository(t: api.Target, ctx: PluginHandlerContext) {
  return connect(
    await resolveTarget(
      t.connection,
      t.repo,
      await directory(ctx, t.workspaceId),
      t.workspaceId,
      t.browse,
    ),
    t.repo,
  );
}
async function directory(ctx: PluginHandlerContext, id: string) {
  const workspace = ctx.paseo.workspaces.ref(id);
  if (!workspace.directory) await workspace.refresh();
  return workspace.directory ?? undefined;
}
export default function contribute(server: PluginServerContext) {
  server.handle(deleteConnection, removeConnection);
  server.handle(listConnections, () => connectionList());
  server.handle(verifyConnection, (draft) => checkConnection(draft));
  server.handle(api.searchRepositories, (i) =>
    searchRepositories(i.connection, i.q, i.page),
  );
  server.handle(api.targets, async (i, ctx) =>
    discover(i.workspaceId, await directory(ctx, i.workspaceId)),
  );
  server.handle(api.identity, async (i, ctx) =>
    (await repository(i, ctx)).identity(),
  );
  server.handle(api.unreadItems, async (i, ctx) =>
    (await repository(i, ctx)).unreadItems(),
  );
  server.handle(api.markItemRead, async (i, ctx) =>
    (await repository(i, ctx)).markItemRead(i.n, i.id, i.updated),
  );
  server.handle(api.listCounts, async (i, ctx) =>
    (await repository(i, ctx)).counts(i.state, i.q, i.milestone),
  );
  server.handle(api.list, async (i, ctx) =>
    (await repository(i, ctx)).list(i.kind, i.state, i.page, i.q, i.milestone),
  );
  server.handle(api.detail, async (i, ctx) =>
    (await repository(i, ctx)).item(i.n, i.kind),
  );
  server.handle(api.commentImage, async (i, ctx) => {
    const provider = await repository(i, ctx);
    if (!provider.commentImage) throw Error("当前连接不支持此图片。");
    return provider.commentImage(i.name);
  });
  server.handle(api.comment, async (i, ctx) =>
    (await repository(i, ctx)).comment(i.n, i.cid),
  );
  server.handle(api.timelineAnchor, async (i, ctx) =>
    (await repository(i, ctx)).timelineAnchor(i.n, i.cid),
  );
  server.handle(api.timeline, async (i, ctx) =>
    (await repository(i, ctx)).timeline(i.n, i.page),
  );
  server.handle(api.milestones, async (i, ctx) =>
    (await repository(i, ctx)).milestones(i.page),
  );
  server.handle(api.assets, async (i, ctx) =>
    (await repository(i, ctx)).assets(i.cid),
  );
  server.handle(api.reviewNotes, async (i, ctx) =>
    (await repository(i, ctx)).reviewNotes(i.n, i.reviewId, i.page),
  );
  server.handle(api.branchCleanup, async (i, ctx) =>
    (await repository(i, ctx)).branchCleanup(i.n, i.head),
  );
  server.handle(api.commitPull, async (i, ctx) =>
    (await repository(i, ctx)).commitPull(i.sha, i.related),
  );
  server.handle(api.dispatchAction, async (i, ctx) =>
    (await repository(i, ctx)).dispatchAction(i.workflow, i.ref, i.inputs),
  );
  server.handle(api.actionRuns, async (i, ctx) =>
    (await repository(i, ctx)).actionRuns(i.page),
  );
  server.handle(api.actionRunDetail, async (i, ctx) =>
    (await repository(i, ctx)).actionRunDetail(i.id),
  );
  server.handle(api.actionJobs, async (i, ctx) =>
    (await repository(i, ctx)).actionJobs(i.id, i.page),
  );
  server.handle(api.actionJobDetail, async (i, ctx) =>
    (await repository(i, ctx)).actionJobDetail(i.id),
  );
  server.handle(api.actionLog, async (i, ctx) =>
    (await repository(i, ctx)).actionLog(i.id),
  );
  server.handle(api.controlRun, async (i, ctx) =>
    (await repository(i, ctx)).controlRun(i.id, i.operation),
  );
  server.handle(api.commits, async (i, ctx) =>
    (await repository(i, ctx)).commits(i.n, i.page),
  );
  server.handle(api.pushed, async (i, ctx) =>
    (await repository(i, ctx)).pushed(i.ids),
  );
  server.handle(api.checks, async (i, ctx) =>
    (await repository(i, ctx)).checks(i.head, i.page),
  );
  server.handle(api.files, async (i, ctx) =>
    (await repository(i, ctx)).files(i.n, i.page, i.commit),
  );
  server.handle(api.diff, async (i, ctx) =>
    (await repository(i, ctx)).diff(
      i.n,
      i.path,
      i.previous,
      i.head,
      i.commit,
      i.filePage,
    ),
  );
  server.handle(api.contextLines, async (i, ctx) =>
    (await repository(i, ctx)).contextLines(
      i.n,
      i.path,
      i.head,
      i.start,
      i.count,
      i.commit,
    ),
  );
  server.handle(api.suggest, async (i, ctx) =>
    (await repository(i, ctx)).suggest(i.type, i.q),
  );
  server.handle(api.mutate, async (i, ctx) =>
    (await repository(i, ctx)).change(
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
