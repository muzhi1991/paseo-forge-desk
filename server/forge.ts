import { withoutWipPrefix } from "../shared/wip.ts";
import { runInfo, jobInfo, logTail } from "./actions.ts";
import { timelinePageSize } from "../shared/timeline.ts";
import { unreadThreads } from "./notifications.ts";
import { readAttachment } from "./attachment.ts";
import type { Connection } from "./config.ts";
import type {
  Command,
  Event,
  Item,
  Milestone,
  MergeStyle,
  Commit,
} from "../shared/contracts.ts";
type Obj = Record<string, any>;
const num = (v: unknown) => Number(v) || 0;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const login = (v: Obj | undefined) => str(v?.login) || str(v?.username);
// Forgejo/Gitea put the originating repository and commit subject in a
// generated anchor in the timeline body. Treat its content as plain text.
function commitReference(row: Obj, repoUrl: string) {
  const sha = str(row.ref_commit_sha);
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(sha)) return {};
  const short = sha.slice(0, 8),
    fallback = { target: short, targetUrl: repoUrl + "/commit/" + sha };
  const anchor =
    /<a\b[^>]*?\shref\s*=\s*(["'])([^"']+)\1[^>]*>([\s\S]*?)<\/a>/i.exec(
      str(row.body),
    );
  if (!anchor) return fallback;
  try {
    const url = new URL(anchor[2], repoUrl + "/");
    if (
      url.origin !== new URL(repoUrl).origin ||
      url.username ||
      url.password ||
      !url.pathname.toLowerCase().endsWith("/commit/" + sha.toLowerCase())
    )
      return fallback;
    const subject = anchor[3]
      .replace(/<[^>]+>/g, "")
      .replace(
        /&(amp|lt|gt|quot|#39|#34);/g,
        (_, s: string) =>
          ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", "#34": '"' })[
            s
          ]!,
      )
      .trim()
      .split(/\r?\n/)[0];
    return {
      target: subject && subject !== sha ? short + " · " + subject : short,
      targetUrl: url.href,
    };
  } catch {
    return fallback;
  }
}
function pushInfo(body: unknown) {
  try {
    const push = JSON.parse(str(body));
    if (!Array.isArray(push?.commit_ids)) return undefined;
    return {
      ids: push.commit_ids.filter(
        (v: unknown): v is string =>
          typeof v === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(v),
      ),
      force: push.is_force_push === true,
    };
  } catch {
    return undefined;
  }
}
export function mapCommit(row: Obj): Commit {
  return {
    sha: str(row.sha),
    subject: str(row.commit?.message).split(/\r?\n/)[0],
    author: login(row.author) || str(row.commit?.author?.name),
    url: str(row.html_url),
  };
}
function mapAttachments(rows: Obj[]) {
  return rows.map((o) => ({
    id: o.id,
    name: str(o.name),
    url: str(o.browser_download_url),
  }));
}
export function mapItem(o: Obj, kind: Item["kind"]): Item {
  return {
    ...(kind === "pull"
      ? {
          draft: o.draft === true,
          sourceBranch: str(o.head?.ref),
          sourceRepo: str(o.head?.repo?.full_name),
          baseBranch: str(o.base?.ref),
          mergeable: typeof o.mergeable === "boolean" ? o.mergeable : undefined,
        }
      : {}),
    n: o.number,
    kind,
    title: o.title,
    body: str(o.body),
    author: login(o.user),
    url: o.html_url,
    state: o.merged || o.pull_request?.merged ? "merged" : o.state,
    locked: !!o.is_locked,
    labels: (o.labels || []).map((l: Obj) => l.name),
    assignees: (o.assignees || []).map(login),
    milestone: num(o.milestone?.id),
    milestoneTitle: str(o.milestone?.title),
    head: str(o.head?.sha),
    branch: o.head && o.base ? o.base.ref + " ← " + o.head.ref : "",
  };
}
let cachedDiff:
  | { key: string; index: ReturnType<typeof indexDiff>; until: number }
  | undefined;
function unquoteGitPath(value: string) {
  if (!value.startsWith('"')) return value.split("\t")[0];
  return value
    .trim()
    .slice(1, -1)
    .replace(/(?:\\[0-7]{3})+/g, (chunk) =>
      Buffer.from(
        chunk
          .split("\\")
          .filter(Boolean)
          .map((v) => parseInt(v, 8)),
      ).toString(),
    )
    .replace(/\\(["\\])/g, "$1");
}
function indexDiff(raw: string, listFiles = false) {
  const paths = new Map<string, string>(),
    headers = new Map<string, string>();
  const files: {
    path: string;
    previous: string;
    added: number;
    deleted: number;
  }[] = [];
  for (const block of raw.split(/^diff --git /m).slice(1)) {
    const hunk = block.indexOf("\n@@ ");
    const header = block.slice(0, hunk < 0 ? block.length : hunk).split("\n");
    headers.set(header[0], block);
    const field = (prefix: string) =>
      unquoteGitPath(
        header.find((line) => line.startsWith(prefix))?.slice(prefix.length) ??
          "",
      );
    const to = field("+++ "),
      from = field("--- ");
    const previous = field("rename from ") || field("copy from ");
    // Binary, empty and mode-only changes can have only a diff --git header.
    const same = /^a\/(.+) b\/\1$/.exec(header[0]);
    const quoted = /"b\/(?:[^"\\]|\\.)*"$/.exec(header[0]);
    const path =
      field("rename to ") ||
      field("copy to ") ||
      (to.startsWith("b/")
        ? to.slice(2)
        : from.startsWith("a/")
          ? from.slice(2)
          : (same?.[1] ?? (quoted ? unquoteGitPath(quoted[0]).slice(2) : "")));
    if (!path) continue;
    paths.set(path, block);
    if (!listFiles) continue;
    const content = hunk < 0 ? "" : block.slice(hunk);
    files.push({
      path,
      previous,
      added: content.match(/^\+/gm)?.length ?? 0,
      deleted: content.match(/^-/gm)?.length ?? 0,
    });
  }
  return { paths, headers, files };
}
export function filePatch(
  source: string | ReturnType<typeof indexDiff>,
  path: string,
  previous: string,
) {
  const index = typeof source === "string" ? indexDiff(source) : source;
  const block =
    index.paths.get(path) ??
    index.headers.get("a/" + (previous || path) + " b/" + path);
  if (!block)
    return {
      patch: "未找到可定位的文本差异（文件可能为二进制或路径经过转义）。",
      truncated: true,
    };
  const start = block.indexOf("\n@@ ");
  if (start < 0) return { patch: block.slice(0, 4000), truncated: true };
  const lines = block.slice(start + 1).split("\n");
  return {
    patch: lines.slice(0, 1500).join("\n").slice(0, 180000),
    truncated: lines.length > 1500 || block.length > 180000,
  };
}
export class Forge {
  private readonly root: string;
  private readonly c: Connection;
  constructor(c: Connection, repo: string) {
    this.c = c;
    this.root = "/repos/" + repo.split("/").map(encodeURIComponent).join("/");
  }
  private async call(
    path: string,
    method = "GET",
    data?: unknown,
    raw: boolean | "count" = false,
  ): Promise<any> {
    const token = this.c.tokenEnv ? process.env[this.c.tokenEnv] : this.c.token;
    if (!token) throw Error("连接缺少凭据。");
    const form = data instanceof FormData;
    const res = await fetch(this.c.url.replace(/\/$/, "") + "/api/v1" + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(25000),
      headers: {
        Authorization: "token " + token,
        ...(raw === true && path.endsWith("/logs")
          ? { Range: "bytes=-65536" }
          : {}),
        ...(data !== undefined && !form
          ? { "Content-Type": "application/json" }
          : {}),
      },
      body: data === undefined ? undefined : form ? data : JSON.stringify(data),
    });
    if (!res.ok) {
      if (res.status === 409 && method === "POST" && path.endsWith("/merge")) {
        const report = await res.json().catch(() => null);
        if (
          /\bCONFLICT\b/i.test(str(report?.StdOut) + " " + str(report?.StdErr))
        )
          throw Error("此次合并存在内容冲突。请在源分支解决冲突后刷新 PR。");
        if (/head out of date/i.test(str(report?.message)))
          throw Error("源分支已有新提交，请刷新并重新核对。");
      }
      const reason: Record<number, string> = {
        401: "令牌失效，请更新 daemon 的连接凭据。",
        403: "当前账号或令牌无权执行此操作。",
        404: "资源不存在或当前账号不可见。",
        405: "仓库规则或当前 PR 状态不允许此操作。",
        409: "远端状态冲突，请刷新。",
        422: "请检查提交的字段及当前条目状态。",
        429: "请求已限流，请稍后重试。",
      };
      throw Error(
        "Forge " +
          method +
          " 请求失败（HTTP " +
          res.status +
          "）。" +
          (reason[res.status] || ""),
      );
    }
    if (raw === "count") {
      const total = res.headers.get("x-total-count");
      if (total !== null && /^\d+$/.test(total)) {
        await res.body?.cancel();
        return Number(total);
      }
      const rows = await res.json();
      return Array.isArray(rows) && rows.length === 0 ? 0 : null;
    }
    if (raw) {
      if (num(res.headers.get("content-length")) > 12_000_000) {
        await res.body?.cancel();
        throw Error("差异超过读取上限，请打开原网页。");
      }
      const reader = res.body!.getReader(),
        parts: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 12_000_000) {
          await reader.cancel();
          throw Error("差异超过读取上限，请打开原网页。");
        }
        parts.push(value);
      }
      return Buffer.concat(parts).toString("utf8");
    }
    const text = await res.text();
    return text ? (JSON.parse(text) ?? []) : [];
  }
  private req(path: string, method = "GET", data?: unknown) {
    return this.call(this.root + path, method, data);
  }
  async searchRepositories(q: string, page: number): Promise<string[]> {
    const params = new URLSearchParams({
      q,
      page: String(page),
      limit: "20",
      private: "true",
      sort: "alpha",
    });
    const result = await this.call("/repos/search?" + params);
    return result.data.map((r: Obj) => r.full_name);
  }
  async verifyLogin() {
    let user;
    try {
      user = await this.call("/user");
    } catch (error) {
      if (error instanceof SyntaxError)
        throw Error("响应格式错误，请检查实例根地址。");
      throw error;
    }
    const name = login(user);
    if (!name) throw Error("实例未返回登录账号，请检查地址和 token。");
    return name;
  }
  async identity() {
    const [user, repo] = await Promise.all([this.call("/user"), this.req("")]);
    const flags: Record<MergeStyle, boolean> = {
      merge: repo.allow_merge_commits,
      rebase: repo.allow_rebase,
      "rebase-merge": repo.allow_rebase_explicit,
      squash: repo.allow_squash_merge,
      "fast-forward-only": repo.allow_fast_forward_only_merge,
    };
    const methods = (Object.keys(flags) as MergeStyle[]).filter(
      (m) => flags[m],
    );
    methods.sort(
      (a, b) =>
        Number(b === repo.default_merge_style) -
        Number(a === repo.default_merge_style),
    );
    return {
      methods,
      autoMerge: this.c.kind === "forgejo",
      login: login(user),
      write: !!(repo.permissions?.push || repo.permissions?.admin),
      archived: !!repo.archived,
      url: repo.html_url,
    };
  }
  private listPath(
    kind: Item["kind"],
    state: string,
    page: number,
    q: string,
    milestone: number,
    limit = 30,
  ) {
    const params = new URLSearchParams({
      type: kind === "pull" ? "pulls" : "issues",
      state,
      page: String(page),
      limit: String(limit),
      q,
    });
    if (milestone) params.set("milestones", String(milestone));
    return "/issues?" + params;
  }
  async unreadItems() {
    return unreadThreads(
      await this.req("/notifications?status-types=unread&limit=50"),
    );
  }
  async markItemRead(n: number, id: string, updated: string) {
    // Resolve from this repository so a stale or foreign thread cannot be marked.
    const thread = (await this.unreadItems()).find(
      (t) => t.n === n && t.id === id && t.updated === updated,
    );
    if (!thread) return false;
    await this.call(
      "/notifications/threads/" + thread.id + "?to-status=read",
      "PATCH",
    );
    return true;
  }
  async counts(state: string, q: string, milestone: number) {
    const [issue, pull] = await Promise.all([
      this.count("issue", state, q, milestone),
      this.count("pull", state, q, milestone),
    ]);
    return { issue, pull };
  }
  async count(
    kind: Item["kind"],
    state: string,
    q: string,
    milestone: number,
  ): Promise<number | null> {
    if (/^#?\d+$/.test(q.trim()))
      return (await this.list(kind, state, 1, q, milestone)).length;
    return this.call(
      this.root + this.listPath(kind, state, 1, q, milestone, 1),
      "GET",
      undefined,
      "count",
    );
  }
  async list(
    kind: Item["kind"],
    state: string,
    page: number,
    q: string,
    milestone: number,
  ) {
    const number = q.trim().match(/^#?(\d+)$/);
    if (number) {
      if (page !== 1) return [];
      let o;
      try {
        o = await this.req("/issues/" + number[1]);
      } catch (e) {
        if (String(e).includes("HTTP 404")) return [];
        throw e;
      }
      if (
        !!o.pull_request !== (kind === "pull") ||
        o.state !== state ||
        (milestone && o.milestone?.id !== milestone)
      )
        return [];
      return [mapItem(o, kind)];
    }
    const rows = await this.req(this.listPath(kind, state, page, q, milestone));
    return rows.map((o: Obj) => mapItem(o, kind)) as Item[];
  }
  async item(n: number, kind: Item["kind"]): Promise<Item> {
    const row = await this.req(
      "/" + (kind === "pull" ? "pulls" : "issues") + "/" + n,
    );
    if (kind === "issue" && row.pull_request) return this.item(n, "pull");
    return mapItem(row, kind);
  }
  async comment(n: number, cid: number): Promise<Event> {
    const o = await this.req("/issues/comments/" + cid);
    const base = this.c.url.replace(/\/+$/, "");
    const parents = ["issues", "pulls"].map(
      (kind) => base + "/api/v1" + this.root + "/" + kind + "/" + n,
    );
    const web = base + this.root.slice("/repos".length);
    const permalinks = ["issues", "pulls"].map(
      (kind) => web + "/" + kind + "/" + n + "#issuecomment-" + cid,
    );
    const parent = o.issue_url || o.pull_request_url;
    if (
      o.id !== cid ||
      !(parent
        ? parents.includes(parent) ||
          [web + "/issues/" + n, web + "/pulls/" + n].includes(parent)
        : permalinks.includes(o.html_url))
    )
      throw Error("无法确认评论属于当前条目。");
    return {
      id: "comment:" + cid,
      type: "comment",
      commentId: cid,
      author: login(o.user),
      at: str(o.created_at),
      updated: str(o.updated_at),
      body: str(o.body),
      url: str(o.html_url),
      reviewId: 0,
      target: "",
      targetUrl: "",
      ...("assets" in o ? { attachments: mapAttachments(o.assets ?? []) } : {}),
    };
  }
  private timelineRows(n: number, page: number): Promise<Obj[]> {
    return this.req(
      "/issues/" + n + "/timeline?page=" + page + "&limit=" + timelinePageSize,
    );
  }
  async timelineAnchor(n: number, cid: number) {
    const comment = await this.comment(n, cid),
      time = Date.parse(comment.at);
    if (!Number.isFinite(time)) throw Error("无法定位评论时间。");
    // Forgejo/Gitea paginate by creation time, then numeric ID for ties.
    let low = 1,
      high: number | undefined,
      page = 1;
    while (page <= 100000) {
      const rows = await this.timelineRows(n, page);
      if (rows.some((r) => r.type === "comment" && r.id === cid))
        return { page, rows: await this.timelineEvents(n, page, rows) };
      const last = rows.at(-1),
        lastTime = Date.parse(last?.created_at);
      if (last && (lastTime < time || (lastTime === time && last.id < cid)))
        low = page + 1;
      else high = page - 1;
      if (high !== undefined && low > high) break;
      if (low > 100000) break;
      page =
        high === undefined
          ? Math.min(100000, page * 2)
          : Math.floor((low + high) / 2);
    }
    throw Error("未在当前时间线中找到该评论。");
  }
  async timeline(n: number, page: number): Promise<Event[]> {
    return this.timelineEvents(n, page, await this.timelineRows(n, page));
  }
  private async timelineEvents(
    n: number,
    page: number,
    rows: Obj[],
  ): Promise<Event[]> {
    // Timeline events omit attachments. Read metadata in bulk for the common
    // case; mixed event/comment pagination can leave individual rows unmatched.
    const attachments = new Map<number, ReturnType<typeof mapAttachments>>();
    if (rows.some((o: Obj) => o.type === "comment" && !("assets" in o))) {
      try {
        const comments = await this.req(
          "/issues/" +
            n +
            "/comments?page=" +
            page +
            "&limit=" +
            timelinePageSize,
        );
        for (const comment of comments)
          if ("assets" in comment)
            attachments.set(comment.id, mapAttachments(comment.assets ?? []));
      } catch {
        /* The individual comment asset endpoint is the compatibility fallback. */
      }
    }
    return rows.map((o: Obj) => ({
      ...(o.type === "comment"
        ? {
            attachments:
              "assets" in o
                ? mapAttachments(o.assets ?? [])
                : attachments.get(o.id),
          }
        : {}),
      id: o.type + ":" + o.id,
      type: str(o.type),
      author: login(o.user),
      at: str(o.created_at),
      body: o.type === "pull_push" ? "" : str(o.body),
      ...(o.type === "change_title" ? { oldTitle: str(o.old_title) } : {}),
      ...(o.type === "pull_push" ? { push: pushInfo(o.body) } : {}),
      url: str(o.html_url),
      target:
        str(o.ref_issue?.title) ||
        str(o.label?.name) ||
        str(o.milestone?.title) ||
        login(o.assignee) ||
        str(o.new_title) ||
        str(o.ref_commit_sha),
      targetUrl: str(o.ref_issue?.html_url),
      ...(o.type === "commit_ref"
        ? commitReference(
            o,
            this.c.url.replace(/\/+$/, "") + this.root.slice("/repos".length),
          )
        : {}),
      commentId: o.type === "comment" ? num(o.id) : 0,
      reviewId: num(o.review_id),
      updated: str(o.updated_at),
    }));
  }
  async reviewNotes(n: number, reviewId: number, page: number) {
    return (
      await this.req(
        "/pulls/" +
          n +
          "/reviews/" +
          reviewId +
          "/comments?limit=50&page=" +
          page,
      )
    ).map((o: Obj) => ({
      id: o.id,
      path: str(o.path),
      line: num(o.position) || num(o.original_position),
      body: str(o.body),
      author: login(o.user),
      url: str(o.html_url),
    }));
  }
  async assets(cid: number) {
    return mapAttachments(
      await this.req("/issues/comments/" + cid + "/assets"),
    );
  }
  async milestones(page: number): Promise<Milestone[]> {
    return (await this.req("/milestones?state=all&limit=50&page=" + page)).map(
      (o: Obj) => ({
        id: o.id,
        title: o.title,
        description: str(o.description),
        due: str(o.due_on).slice(0, 10),
        state: o.state,
        open: num(o.open_issues),
        closed: num(o.closed_issues),
      }),
    );
  }
  private async cleanupReason(pr: Obj, head: string): Promise<string> {
    const repo = pr.head?.repo,
      branch = str(pr.head?.ref),
      name = str(repo?.full_name);
    if (pr.head?.sha !== head || pr.state !== "open" || pr.merged)
      return "PR 已更新，请刷新。";
    if (!branch || !/^[^/]+\/[^/]+$/.test(name) || !repo.default_branch)
      return "无法确认源分支信息。";
    if (branch === repo.default_branch) return "默认分支不能删除。";
    if (branch === pr.base?.ref && repo.id && repo.id === pr.base?.repo_id)
      return "源分支同时是目标分支。";
    if (repo.archived || repo.permissions?.push === false)
      return "当前账号不能删除此源分支。";
    const info = await this.call(
      "/repos/" +
        name.split("/").map(encodeURIComponent).join("/") +
        "/branches/" +
        branch.split("/").map(encodeURIComponent).join("/"),
    );
    if (info.protected === true) return "受保护的分支不能删除。";
    if (info.protected !== false || info.commit?.id !== head)
      return "无法确认源分支状态，请刷新。";
    return "";
  }
  async branchCleanup(n: number, head: string) {
    return {
      reason: await this.cleanupReason(await this.req("/pulls/" + n), head),
    };
  }
  async commitPull(sha: string, related: number[]): Promise<number | null> {
    try {
      const merged = await this.req("/commits/" + sha + "/pull");
      if (merged?.number) return merged.number;
    } catch (error) {
      if (!String(error).includes("HTTP 404")) throw error;
    }
    // The reverse lookup only indexes merge SHAs. Check actual PR commits
    // for related PRs and a bounded set of recently updated candidates.
    const recent: Obj[] = await this.req(
      "/pulls?state=all&sort=recentupdate&limit=6",
    );
    const head = recent.find((pr) => pr.head?.sha === sha);
    if (head) return head.number;
    const candidates = [
      ...new Set([...related, ...recent.map((pr) => pr.number)]),
    ];
    for (let i = 0; i < candidates.length; i += 3) {
      const matches = await Promise.all(
        candidates.slice(i, i + 3).map(async (n) => {
          for (let page = 1; page <= 3; page++) {
            const rows = await this.commits(n, page);
            if (rows.some((row) => row.sha === sha)) return n;
            if (rows.length < 30) break;
          }
          return null;
        }),
      );
      const match = matches.find((n) => n !== null);
      if (match) return match;
    }
    return null;
  }

  async actionRuns(page: number) {
    const result = await this.req("/actions/runs?limit=20&page=" + page);
    return result.workflow_runs.map(runInfo);
  }
  async actionRunDetail(id: number) {
    return runInfo(await this.req("/actions/runs/" + id));
  }
  async actionJobs(id: number, page: number) {
    const rows = await this.req("/actions/runs/" + id + "/jobs");
    return rows.slice((page - 1) * 30, page * 30).map(jobInfo);
  }
  async actionJobDetail(id: number) {
    return jobInfo(await this.req("/actions/jobs/" + id));
  }
  async actionLog(id: number) {
    return logTail(
      await this.call(
        this.root + "/actions/jobs/" + id + "/logs",
        "GET",
        undefined,
        true,
      ),
    );
  }
  async dispatchAction(
    workflow: string,
    ref: string,
    inputs: Record<string, string>,
  ) {
    await this.req(
      "/actions/workflows/" + encodeURIComponent(workflow) + "/dispatches",
      "POST",
      { ref, inputs },
    );
    return true;
  }
  async controlRun(id: number, operation: "cancel" | "rerun") {
    await this.req("/actions/runs/" + id + "/" + operation, "POST");
    return true;
  }
  async commits(n: number, page: number): Promise<Commit[]> {
    return (
      await this.req("/pulls/" + n + "/commits?limit=30&page=" + page)
    ).map(mapCommit);
  }
  async pushed(ids: string[]): Promise<Commit[]> {
    return Promise.all(
      ids.map(async (sha) => {
        try {
          return mapCommit(
            await this.req("/git/commits/" + sha + "?stat=false&files=false"),
          );
        } catch (error) {
          if (!String(error).includes("HTTP 404")) throw error;
          return {
            sha,
            subject: "",
            author: "",
            url:
              this.c.url.replace(/\/$/, "") +
              this.root.slice(6) +
              "/commit/" +
              sha,
          };
        }
      }),
    );
  }
  async checks(head: string, page: number) {
    const status = await this.req(
      "/commits/" + head + "/status?limit=30&page=" + page,
    );
    return {
      state: str(status.state),
      rows: (status.statuses ?? []).map((s: Obj) => ({
        name: str(s.context),
        state: str(s.status ?? s.state),
        detail: str(s.description),
        url: str(s.target_url),
      })),
    };
  }
  private async commitDiff(commit: string) {
    const key = JSON.stringify([
      this.c.id,
      this.c.url,
      this.root,
      "commit",
      commit,
      this.c.tokenEnv ? process.env[this.c.tokenEnv] : this.c.token,
    ]);
    if (cachedDiff?.key === key && Date.now() < cachedDiff.until)
      return cachedDiff.index;
    const raw = await this.call(
      this.root + "/git/commits/" + commit + ".diff",
      "GET",
      undefined,
      true,
    );
    const index = indexDiff(raw, true);
    cachedDiff = { key, index, until: Date.now() + 30000 };
    return index;
  }
  async files(n: number, page: number, commit?: string) {
    if (commit)
      return (await this.commitDiff(commit)).files.slice(
        (page - 1) * 30,
        page * 30,
      );
    return (await this.req("/pulls/" + n + "/files?limit=30&page=" + page)).map(
      (o: Obj) => ({
        path: o.filename,
        previous: str(o.previous_filename),
        added: num(o.additions),
        deleted: num(o.deletions),
      }),
    );
  }
  private async checkHead(n: number, head: string) {
    if ((await this.item(n, "pull")).head !== head)
      throw Error("PR 已有新提交，请刷新差异并重新定位行评。");
  }
  async diff(
    n: number,
    path: string,
    previous: string,
    head: string,
    commit?: string,
    _filePage?: number,
  ) {
    if (commit) return filePatch(await this.commitDiff(commit), path, previous);
    await this.checkHead(n, head);
    const key = JSON.stringify([this.c.id, this.c.url, this.root, n, head]);
    if (cachedDiff?.key === key && Date.now() < cachedDiff.until)
      return filePatch(cachedDiff.index, path, previous);
    const raw = await this.call(
      this.root + "/pulls/" + n + ".diff",
      "GET",
      undefined,
      true,
    );
    await this.checkHead(n, head);
    cachedDiff = { key, index: indexDiff(raw), until: Date.now() + 30000 };
    return filePatch(cachedDiff.index, path, previous);
  }
  async contextLines(
    n: number,
    path: string,
    head: string,
    start: number,
    count: number,
    commit?: string,
  ) {
    const parts = path.split("/");
    if (parts.some((s) => !s || s === "." || s === ".."))
      throw Error("无效的文件路径。");
    if (!commit) await this.checkHead(n, head);
    const raw: string = await this.call(
      this.root +
        "/raw/" +
        parts.map(encodeURIComponent).join("/") +
        "?ref=" +
        encodeURIComponent(commit ?? head),
      "GET",
      undefined,
      true,
    );
    if (raw.includes("\0")) throw Error("二进制文件没有文本上下文。");
    const lines = raw.split(/\r?\n/);
    if (lines.at(-1) === "") lines.pop();
    return {
      lines: lines.slice(start - 1, start - 1 + count),
      more: start - 1 + count < lines.length,
    };
  }
  async suggest(type: "@" | "#", q: string) {
    if (type === "@") {
      const result = await this.call(
        "/users/search?limit=10&q=" + encodeURIComponent(q),
      );
      return (result.data || []).map((o: Obj) => ({
        insert: "@" + o.login,
        label: o.full_name || o.login,
      }));
    }
    const clean = q.trim();
    if (/^\d+$/.test(clean)) {
      try {
        const row = await this.req("/issues/" + clean);
        return [
          {
            insert: "#" + row.number,
            label: (row.pull_request ? "PR" : "Issue") + " · " + row.title,
          },
        ];
      } catch {
        /* Continue with title search. */
      }
    }
    const rows = await this.req(
      "/issues?state=all&limit=12&q=" + encodeURIComponent(q),
    );
    return rows.map((o: Obj) => ({
      insert: "#" + o.number,
      label: (o.pull_request ? "PR" : "Issue") + " · " + o.title,
    }));
  }
  async change(
    n: number,
    kind: Item["kind"],
    cmd: Command,
    cwd?: string,
  ): Promise<{ id?: number; url?: string }> {
    const issue = "/issues/" + n,
      pr = "/pulls/" + n;
    if ("cid" in cmd) {
      const current = await this.req("/issues/comments/" + cmd.cid);
      const parent = current.issue_url || current.pull_request_url;
      if (!parent || !new URL(parent).pathname.endsWith("/" + n))
        throw Error("评论与当前条目不符。");
      if ("updated" in cmd && cmd.updated && current.updated_at !== cmd.updated)
        throw Error("评论已变更，请刷新后重新编辑。");
    }
    switch (cmd.op) {
      case "remove-wip": {
        if (kind !== "pull") throw Error("仅支持修改 PR 标题。");
        const current = await this.req(pr);
        if (current.state !== "open" || current.merged || current.merged_at)
          throw Error("PR 已关闭或合并，请刷新。");
        const title = withoutWipPrefix(cmd.title);
        if (!title?.trim()) throw Error("移除 WIP 后需要保留标题。");
        if (current.title === title) return {};
        if (current.title !== cmd.title)
          throw Error("PR 标题已变更，请刷新后重试。");
        await this.req(pr, "PATCH", { title });
        return {};
      }
      case "cancel-auto-merge": {
        if (kind !== "pull" || this.c.kind !== "forgejo")
          throw Error("该平台不支持取消此预约。");
        const current = await this.req(pr);
        if (
          current.state !== "open" ||
          current.merged ||
          current.head?.sha !== cmd.head
        )
          throw Error("PR 状态已变化，请刷新。");
        await this.req(pr + "/merge", "DELETE");
        break;
      }
      case "merge": {
        if (cmd.whenChecksSucceed && this.c.kind !== "forgejo")
          throw Error("该平台不支持此预约方式。");
        if (kind !== "pull") throw Error("仅支持合并 PR。");
        const raw = await this.req(pr);
        const pull = mapItem(raw, "pull");
        if (
          pull.head !== cmd.head ||
          pull.state !== "open" ||
          pull.draft ||
          pull.mergeable !== true
        )
          throw Error("PR 状态已变化或暂不可合并，请刷新。");
        if (cmd.deleteSource) {
          const reason = await this.cleanupReason(raw, cmd.head);
          if (reason) throw Error(reason);
        }
        try {
          await this.req(pr + "/merge", "POST", {
            Do: cmd.method,
            head_commit_id: cmd.head,
            ...(cmd.whenChecksSucceed
              ? { merge_when_checks_succeed: true }
              : {}),
            ...(cmd.deleteSource ? { delete_branch_after_merge: true } : {}),
          });
        } catch (error) {
          // Forgejo merges first. Branch removal can fail after the merge commits.
          if (cmd.deleteSource) {
            const current = await this.item(n, "pull").catch(() => undefined);
            if (current?.state === "merged")
              throw Error("PR 已合并。源分支删除结果待核对，请在源仓库查看。");
            if (!current)
              throw Error("未能核对合并和源分支状态，请刷新 PR 后再操作。");
          }
          throw error;
        }
        break;
      }
      case "create": {
        const row = await this.req("/issues", "POST", {
          title: cmd.title,
          body: cmd.body,
        });
        return { id: row.number };
      }
      case "comment": {
        const row = await this.req(issue + "/comments", "POST", {
          body: cmd.body,
        });
        return { id: row.id, url: row.html_url };
      }
      case "edit":
        await this.req("/issues/comments/" + cmd.cid, "PATCH", {
          body: cmd.body,
        });
        break;
      case "link-assets": {
        const assets = await this.assets(cmd.cid),
          chosen = assets.filter((asset: { id: number }) =>
            cmd.ids.includes(asset.id),
          );
        const current = await this.req("/issues/comments/" + cmd.cid);
        let body = str(current.body);
        for (const a of chosen) {
          const url = new URL(a.url, this.c.url);
          if (
            url.origin !== new URL(this.c.url).origin ||
            url.username ||
            url.password
          )
            throw Error(
              "附件已上传。请检查服务器 ROOT_URL 与连接地址，随后重试写入链接。",
            );
          const href = url.href.replace(/[()<>]/g, (ch) =>
            encodeURIComponent(ch).replace("(", "%28").replace(")", "%29"),
          );
          if (body.includes("(" + href + ")")) continue;
          const label = a.name.replace(/[\[\]\\]/g, "_");
          body +=
            "\n\n" +
            (/\.(png|gif|jpe?g|webp|avif)$/i.test(a.name) ? "!" : "") +
            "[" +
            label +
            "](" +
            href +
            ")";
        }
        if (body !== current.body)
          await this.req("/issues/comments/" + cmd.cid, "PATCH", { body });
        break;
      }
      case "delete":
        await this.req("/issues/comments/" + cmd.cid, "DELETE");
        break;
      case "state": {
        const latest = await this.item(n, kind);
        if (latest.state === "merged") throw Error("PR 已合并。");
        if (latest.state === cmd.state) break;
        await this.req(kind === "pull" ? pr : issue, "PATCH", {
          state: cmd.state,
        });
        break;
      }
      case "assign":
        await this.req(kind === "pull" ? pr : issue, "PATCH", {
          milestone: cmd.milestone,
        });
        break;
      case "milestone": {
        const row = await this.req(
          "/milestones" + (cmd.id ? "/" + cmd.id : ""),
          cmd.id ? "PATCH" : "POST",
          {
            title: cmd.title,
            description: cmd.description,
            state: cmd.state,
            due_on: cmd.due ? cmd.due + "T00:00:00Z" : null,
          },
        );
        return { id: row.id };
      }
      case "review":
        await this.checkHead(n, cmd.head);
        await this.req(pr + "/reviews", "POST", {
          commit_id: cmd.head,
          event: cmd.verdict,
          body: cmd.summary,
          comments: cmd.notes.map((x) => ({
            path: x.path,
            old_position: x.old,
            new_position: x.line,
            body: x.body,
          })),
        });
        break;
      case "react":
        await this.req(
          "/issues/comments/" + cmd.cid + "/reactions",
          cmd.remove ? "DELETE" : "POST",
          { content: cmd.emoji },
        );
        break;
      case "link-images":
        throw Error("当前连接使用评论附件 ID。");
      case "attach": {
        const { bytes, filename } = await readAttachment(cmd, cwd);
        const data = new FormData();
        data.set(
          "attachment",
          new Blob([bytes], {
            type:
              (
                {
                  png: "image/png",
                  jpg: "image/jpeg",
                  jpeg: "image/jpeg",
                  webp: "image/webp",
                  gif: "image/gif",
                } as Record<string, string>
              )[filename.split(".").pop()!.toLowerCase()] ||
              "application/octet-stream",
          }),
          filename,
        );
        const row = await this.req(
          "/issues/comments/" + cmd.cid + "/assets",
          "POST",
          data,
        );
        return { id: row.id, url: row.browser_download_url };
      }
    }
    return {};
  }
}
