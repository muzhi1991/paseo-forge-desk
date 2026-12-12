import { withoutWipPrefix } from "../shared/wip.ts";
import { runInfo, jobInfo, logTail } from "./actions.ts";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";

import { unreadThreads } from "./notifications.ts";
import { readAttachment } from "./attachment.ts";
import { mapCommit, mapItem } from "./forge.ts";
import type { Connection } from "./config.ts";
import type { Repository } from "./providers.ts";
import type { Command, Event, Item, MergeStyle } from "../shared/contracts.ts";
import { timelinePageSize } from "../shared/timeline.ts";
type Row = Record<string, any>;
type Kind = Item["kind"];
type State = "open" | "closed";

const run = promisify(execFile);
const enc = encodeURIComponent;
const paging = (page: number, limit = 30) =>
  new URLSearchParams({
    page: String(page),
    per_page: String(limit),
  }).toString();
function item(row: Row): Item {
  const kind = row.head || row.pull_request ? "pull" : "issue";
  return {
    ...mapItem(
      {
        ...row,
        merged: !!(row.merged_at || row.pull_request?.merged_at),
        is_locked: row.locked,
      },
      kind,
    ),
    milestone: Number(row.milestone?.number) || 0,
  };
}
function event(o: Row, n: number, index: number, page: number): Event {
  const types: Record<string, string> = {
    commented: "comment",
    closed: "close",
    reopened: "reopen",
    reviewed: "review",
    merged: "merge_pull",
    renamed: "change_title",
    labeled: "label",
    unlabeled: "unlabel",
    assigned: "assignees",
    "cross-referenced": "issue_ref",
    referenced: "commit_ref",
    committed: "commit_ref",
    milestoned: "milestone",
    review_requested: "review_request",
  };
  const source = o.source?.issue,
    sha = o.sha || o.commit_id || "";
  return {
    id: String(
      o.node_id || o.event + ":" + (o.id || sha || [n, page, index].join("-")),
    ),
    type: types[o.event] || o.event || "activity",
    author: o.actor?.login || o.user?.login || o.author?.name || "",
    at: o.created_at || o.submitted_at || o.committer?.date || "",
    updated: o.updated_at || "",
    body: o.body || "",
    url: o.html_url || "",
    target:
      source?.title ||
      o.label?.name ||
      o.rename?.to ||
      o.milestone?.title ||
      o.assignee?.login ||
      o.message?.split("\n")[0] ||
      sha.slice(0, 8),
    targetUrl:
      source?.html_url ||
      (sha &&
        (o.html_url ||
          String(o.commit_url || "")
            .replace("https://api.github.com/repos/", "https://github.com/")
            .replace("/commits/", "/commit/"))) ||
      "",
    commentId: o.event === "commented" ? o.id : 0,
    reviewId: o.event === "reviewed" ? o.id : 0,
    oldTitle: o.rename?.from,
    attachments: [],
  };
}

export class GitHub implements Repository {
  private readonly connection: Connection;
  private readonly root: string;
  private readonly repo: string;
  constructor(connection: Connection, repo: string) {
    if (connection.url.replace(/\/+$/, "") !== "https://github.com")
      throw Error("GitHub 连接地址应为 https://github.com。");
    this.connection = connection;
    this.repo = repo;
    this.root = "/repos/" + repo.split("/").map(enc).join("/");
  }
  private async api(
    path: string,
    method = "GET",
    data?: unknown,
    media = "application/vnd.github+json",
  ): Promise<any> {
    const accept =
      media === "text/plain" ? "application/vnd.github+json" : media;
    const token = this.connection.tokenEnv
      ? process.env[this.connection.tokenEnv]
      : this.connection.token;
    if (!this.connection.tokenEnv && !token) {
      // Let gh use its own credential store and HTTP proxy configuration.
      const args = [
        "api",
        "--hostname",
        "github.com",
        "--method",
        method,
        "-H",
        "Accept: " + accept,
        "-H",
        "X-GitHub-Api-Version: 2022-11-28",
        path,
      ];
      if (data !== undefined) args.push("--input", "-");
      const output = await new Promise<string>((resolve, reject) => {
        const child = execFile(
          "gh",
          args,
          { timeout: 25000, maxBuffer: 12_000_000, encoding: "utf8" },
          (err, stdout, stderr) => {
            if (!err) {
              resolve(stdout);
              return;
            }
            const status = stderr.match(/HTTP (\d{3})/);
            reject(
              Error(
                status
                  ? "GitHub HTTP " +
                      status[1] +
                      " · " +
                      stderr.split("\n")[0].replace(/^gh: /, "").slice(0, 230)
                  : method === "GET" || err.code === "ENOENT"
                    ? "GitHub CLI 请求失败，请检查 daemon 的 gh 登录、网络和响应大小。"
                    : "GitHub 写入结果未知，请刷新核对。",
              ),
            );
          },
        );
        child.stdin?.on("error", () => {});
        child.stdin?.end(data === undefined ? undefined : JSON.stringify(data));
      });
      return media.includes("raw") || media === "text/plain"
        ? output
        : output
          ? JSON.parse(output)
          : null;
    }
    if (!token) throw Error("GitHub token 环境变量未设置。");
    let res = await fetch("https://api.github.com" + path, {
      method,
      redirect: media === "text/plain" ? "manual" : "error",
      signal: AbortSignal.timeout(25000),
      headers: {
        Authorization: "Bearer " + token,
        Accept: accept,
        "User-Agent": "paseo-forge-desk",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(data ? { "Content-Type": "application/json" } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    if (media === "text/plain" && res.status === 302) {
      const link = new URL(res.headers.get("location") || "");
      if (link.protocol !== "https:" || link.username || link.password)
        throw Error("无效的 GitHub 日志下载链接");
      res = await fetch(link, {
        redirect: "error",
        headers: { Range: "bytes=-65536" },
        signal: AbortSignal.timeout(25000),
      });
    }
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw Error(
        "GitHub HTTP " +
          res.status +
          " · " +
          String(e.message || res.statusText).slice(0, 300),
      );
    }
    if (res.status === 204) return null;
    if (media.includes("raw") || media === "text/plain") {
      const reader = res.body!.getReader();
      const parts: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 12_000_000) {
          await reader.cancel();
          throw Error("文件过大，请打开原网页。");
        }
        parts.push(value);
      }
      return Buffer.concat(parts).toString("utf8");
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  private req(path: string, method = "GET", data?: unknown) {
    return this.api(this.root + path, method, data);
  }
  async verifyLogin(): Promise<string> {
    return (await this.api("/user")).login;
  }
  async searchRepositories(q: string, page: number): Promise<string[]> {
    const rows = q
      ? (
          await this.api(
            "/search/repositories?q=" +
              enc(q + " in:name") +
              "&" +
              paging(page, 20),
          )
        ).items
      : await this.api("/user/repos?sort=updated&" + paging(page, 20));
    return rows.map((r: Row) => r.full_name);
  }
  async identity() {
    const [login, r] = await Promise.all([this.verifyLogin(), this.req("")]);
    const methods: MergeStyle[] = [];
    if (r.allow_merge_commit) methods.push("merge");
    if (r.allow_squash_merge) methods.push("squash");
    if (r.allow_rebase_merge) methods.push("rebase");
    return {
      login,
      write: !!r.permissions?.push,
      archived: !!r.archived,
      url: String(r.html_url),
      methods,
      autoMerge: false,
      attachments: !!r.permissions?.push,
      imagesOnly: true,
    };
  }
  private async searchItems(
    kind: Kind,
    state: State,
    page: number,
    q: string,
    milestone: number,
    limit: number,
  ) {
    let search =
      "repo:" +
      this.repo +
      " is:" +
      (kind === "pull" ? "pr" : "issue") +
      " is:" +
      state;
    if (milestone) {
      const ms = await this.req("/milestones/" + milestone);
      search += " milestone:" + JSON.stringify(ms.title);
    }
    if (q.trim()) search += " in:title " + JSON.stringify(q.trim());
    return this.api(
      "/search/issues?q=" +
        enc(search) +
        "&sort=created&order=desc&" +
        paging(page, limit),
    );
  }
  async unreadItems() {
    return unreadThreads(
      await this.req("/notifications?all=false&per_page=50"),
    );
  }
  async markItemRead(n: number, id: string, updated: string) {
    // Resolve from this repository so a stale or foreign thread cannot be marked.
    const thread = (await this.unreadItems()).find(
      (t) => t.n === n && t.id === id && t.updated === updated,
    );
    if (!thread) return false;
    await this.api("/notifications/threads/" + thread.id, "PATCH");
    return true;
  }
  async counts(state: State, q: string, milestone: number) {
    if (q.trim() || milestone) {
      const [issue, pull] = await Promise.all([
        this.count("issue", state, q, milestone),
        this.count("pull", state, q, milestone),
      ]);
      return { issue, pull };
    }
    // The search index may lag or omit PRs. Repository connections count the
    // same PRs as the pulls endpoint, including merged PRs in the closed tab.
    const [owner, name] = this.repo.split("/");
    const result = await this.api("/graphql", "POST", {
      query: `query($owner:String!, $name:String!, $issues:[IssueState!]!, $pulls:[PullRequestState!]!) {
        repository(owner:$owner, name:$name) {
          issues(states:$issues) { totalCount }
          pullRequests(states:$pulls) { totalCount }
        }
      }`,
      variables: {
        owner,
        name,
        issues: [state.toUpperCase()],
        pulls: state === "open" ? ["OPEN"] : ["CLOSED", "MERGED"],
      },
    });
    const repo = result.data?.repository;
    return {
      issue: repo?.issues?.totalCount ?? null,
      pull: repo?.pullRequests?.totalCount ?? null,
    };
  }
  async count(
    kind: Kind,
    state: State,
    q: string,
    milestone: number,
  ): Promise<number | null> {
    if (/^#?\d+$/.test(q.trim()))
      return (await this.list(kind, state, 1, q, milestone)).length;
    const result = await this.searchItems(kind, state, 1, q, milestone, 1);
    return !result.incomplete_results &&
      Number.isSafeInteger(result.total_count)
      ? result.total_count
      : null;
  }
  async list(
    kind: Kind,
    state: State,
    page: number,
    q: string,
    milestone: number,
  ) {
    const num = q.trim().match(/^#?(\d+)$/);
    if (num) {
      if (page !== 1) return [];
      try {
        const r = await this.item(+num[1], "issue");
        return r.kind === kind &&
          (r.state === "merged" ? "closed" : r.state) === state &&
          (!milestone || r.milestone === milestone)
          ? [r]
          : [];
      } catch (e) {
        if (String(e).includes("HTTP 404")) return [];
        throw e;
      }
    }
    if (kind === "pull" && !q && !milestone)
      return (await this.req("/pulls?state=" + state + "&" + paging(page))).map(
        item,
      ) as Item[];
    const result = await this.searchItems(kind, state, page, q, milestone, 30);
    return result.items.map(item) as Item[];
  }
  async item(n: number, kind: Kind): Promise<Item> {
    const row = await this.req((kind === "pull" ? "/pulls/" : "/issues/") + n);
    return kind === "issue" && row.pull_request
      ? this.item(n, "pull")
      : item(row);
  }
  async comment(n: number, cid: number) {
    const row = await this.req("/issues/comments/" + cid);
    if (
      row.issue_url.toLowerCase() !==
      ("https://api.github.com" + this.root + "/issues/" + n).toLowerCase()
    )
      throw Error("评论不属于当前条目。");
    return event({ ...row, event: "commented" }, n, 0, 1);
  }
  async timeline(n: number, page: number): Promise<Event[]> {
    return (
      await this.req(
        "/issues/" + n + "/timeline?" + paging(page, timelinePageSize),
      )
    ).map((r: Row, i: number) => event(r, n, i, page));
  }
  async timelineAnchor(n: number, cid: number) {
    await this.comment(n, cid);
    // Comment IDs increase in creation order. Commits and other timeline
    // events can carry unrelated dates, so only use comments to narrow the range.
    let low = 1,
      high: number | undefined,
      page = 1;
    while (high === undefined || low <= high) {
      const rows = await this.timeline(n, page);
      if (rows.some((r) => r.commentId === cid)) return { page, rows };
      const comments = rows.filter((r) => r.commentId > 0);
      if (!rows.length || (comments.length && comments[0].commentId > cid))
        high = page - 1;
      else if (comments.length && comments.at(-1)!.commentId < cid) {
        if (rows.length < timelinePageSize) break;
        low = page + 1;
      } else {
        // A page of only activity supplies no ordering bound. Search the
        // remaining interval in order without skipping any potential match.
        for (let scan = low; high === undefined || scan <= high; scan++) {
          const entries = scan === page ? rows : await this.timeline(n, scan);
          if (entries.some((r) => r.commentId === cid))
            return { page: scan, rows: entries };
          if (entries.length < timelinePageSize) break;
        }
        break;
      }
      page = high === undefined ? page * 2 : Math.floor((low + high) / 2);
    }
    throw Error("时间线中找不到该评论。");
  }
  async reviewNotes(n: number, id: number, page: number) {
    const comments: Row[] = await this.req(
      "/pulls/" + n + "/reviews/" + id + "/comments?" + paging(page, 50),
    );
    const notes = [];
    for (let i = 0; i < comments.length; i += 5) {
      const batch = await Promise.all(
        comments
          .slice(i, i + 5)
          .map((r) =>
            r.line || r.original_line ? r : this.req("/pulls/comments/" + r.id),
          ),
      );
      notes.push(
        ...batch.map((r) => ({
          id: r.id,
          path: r.path,
          line: r.line || r.original_line || 0,
          body: r.body || "",
          author: r.user.login,
          url: r.html_url,
        })),
      );
    }
    return notes;
  }
  async assets() {
    return [];
  }
  async milestones(page: number) {
    return (await this.req("/milestones?state=all&" + paging(page, 50))).map(
      (r: Row) => ({
        id: r.number,
        title: r.title,
        description: r.description || "",
        state: r.state,
        due: r.due_on?.slice(0, 10) || "",
        open: r.open_issues,
        closed: r.closed_issues,
      }),
    );
  }
  async commitPull(sha: string, related: number[]): Promise<number | null> {
    const pulls: Row[] = await this.req("/commits/" + sha + "/pulls");
    return (
      related.find((n) => pulls.some((pr) => pr.number === n)) ??
      pulls.find((pr) => pr.state === "open")?.number ??
      pulls[0]?.number ??
      null
    );
  }

  async actionRuns(page: number) {
    const result = await this.req("/actions/runs?per_page=20&page=" + page);
    return result.workflow_runs.map(runInfo);
  }
  async actionRunDetail(id: number) {
    return runInfo(await this.req("/actions/runs/" + id));
  }
  async actionJobs(id: number, page: number) {
    const result = await this.req(
      "/actions/runs/" + id + "/jobs?per_page=30&page=" + page,
    );
    return result.jobs.map(jobInfo);
  }
  async actionJobDetail(id: number) {
    return jobInfo(await this.req("/actions/jobs/" + id));
  }
  async actionLog(id: number) {
    return logTail(
      await this.api(
        this.root + "/actions/jobs/" + id + "/logs",
        "GET",
        undefined,
        "text/plain",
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
  async commits(n: number, page: number) {
    return (await this.req("/pulls/" + n + "/commits?" + paging(page))).map(
      mapCommit,
    );
  }
  async pushed(ids: string[]) {
    return Promise.all(
      ids.map(async (sha) => mapCommit(await this.req("/commits/" + sha))),
    );
  }
  async checks(head: string, page: number) {
    const [s, r] = await Promise.all([
      this.req("/commits/" + head + "/status?" + paging(page)),
      this.req("/commits/" + head + "/check-runs?" + paging(page)),
    ]);
    const rows = [
      ...s.statuses.map((v: Row) => ({
        name: v.context,
        state: v.state,
        url: v.target_url || "",
        detail: v.description || "",
      })),
      ...r.check_runs.map((v: Row) => ({
        name: v.name,
        state:
          v.status !== "completed"
            ? "pending"
            : ["success", "skipped", "neutral"].includes(v.conclusion)
              ? "success"
              : "failure",
        url: v.html_url || "",
        detail: v.conclusion || v.status,
      })),
    ];
    return {
      state:
        s.state === "failure" ||
        rows.some((x) => ["failure", "error"].includes(x.state))
          ? "failure"
          : (s.total_count > 0 && s.state === "pending") ||
              rows.some((x) => x.state === "pending")
            ? "pending"
            : r.total_count > r.check_runs.length
              ? "partial"
              : rows.length
                ? "success"
                : "",
      rows,
    };
  }
  private async fileRows(
    n: number,
    page: number,
    commit?: string,
  ): Promise<Row[]> {
    return commit
      ? (await this.req("/commits/" + commit + "?" + paging(page))).files || []
      : await this.req("/pulls/" + n + "/files?" + paging(page));
  }
  async files(n: number, page: number, commit?: string) {
    return (await this.fileRows(n, page, commit)).map((f) => ({
      path: f.filename,
      previous: f.previous_filename || "",
      added: f.additions,
      deleted: f.deletions,
      page,
    }));
  }
  async diff(
    n: number,
    path: string,
    previous: string,
    head: string,
    commit?: string,
    filePage?: number,
  ) {
    if (!commit && (await this.item(n, "pull")).head !== head)
      throw Error("PR 已更新，请刷新。");
    for (let page = filePage ?? 1; ; page++) {
      const rows = await this.fileRows(n, page, commit);
      const file = rows.find((r) => r.filename === path);
      if (file) {
        if (typeof file.patch !== "string")
          return {
            patch: "二进制文件或差异超过 GitHub 返回上限。",
            truncated: true,
          };
        const lines = file.patch.split("\n");
        return {
          patch: lines.slice(0, 1500).join("\n").slice(0, 180000),
          truncated: lines.length > 1500 || file.patch.length > 180000,
        };
      }
      if (filePage || rows.length < 30) throw Error("找不到文件，请刷新。");
    }
  }
  async contextLines(
    n: number,
    path: string,
    head: string,
    start: number,
    count: number,
    commit?: string,
  ) {
    if (path.split("/").some((p) => !p || p === "." || p === ".."))
      throw Error("无效文件路径。");
    const raw = await this.api(
      this.root +
        "/contents/" +
        path.split("/").map(enc).join("/") +
        "?ref=" +
        enc(commit || head),
      "GET",
      undefined,
      "application/vnd.github.raw+json",
    );
    const lines = raw.split("\n");
    if (lines.at(-1) === "") lines.pop();
    return {
      lines: lines.slice(start - 1, start - 1 + count),
      more: start - 1 + count < lines.length,
    };
  }
  async suggest(type: "@" | "#", q: string) {
    if (type === "@") {
      const rows = q
        ? (
            await this.api(
              "/search/users?q=" + enc(q + " in:login") + "&per_page=10",
            )
          ).items
        : await this.req("/contributors?per_page=10");
      return rows.map((r: Row) => ({ label: r.login, insert: "@" + r.login }));
    }
    if (/^\d+$/.test(q)) {
      try {
        const r = await this.item(+q, "issue");
        return [{ insert: "#" + r.n, label: r.title }];
      } catch (e) {
        if (!String(e).includes("HTTP 404")) throw e;
      }
    }
    const rows = q
      ? (
          await this.api(
            "/search/issues?q=" +
              enc("repo:" + this.repo + " in:title " + JSON.stringify(q)) +
              "&per_page=10",
          )
        ).items
      : await this.req("/issues?state=all&per_page=10");
    return rows.map((r: Row) => ({ insert: "#" + r.number, label: r.title }));
  }
  private async cleanupTarget(n: number, head: string) {
    const pr = await this.req("/pulls/" + n);
    const branch = String(pr.head.ref),
      repo = pr.head.repo;
    let reason = "";
    if (pr.head.sha !== head || pr.state !== "open")
      reason = "PR 已更新，请刷新。";
    else if (!repo || repo.full_name.toLowerCase() !== this.repo.toLowerCase())
      reason = "仅支持清理同一仓库的源分支。";
    else if (branch === repo.default_branch || branch === pr.base.ref)
      reason = "默认分支和目标分支不能删除。";
    else {
      const info = await this.req("/branches/" + enc(branch));
      if (
        info.protected ||
        info.commit?.sha !== head ||
        repo.permissions?.push === false
      )
        reason = "源分支已更新、受保护或缺少权限。";
    }
    return { reason, branch };
  }
  async branchCleanup(n: number, head: string) {
    return { reason: (await this.cleanupTarget(n, head)).reason };
  }
  private async deleteMergedBranch(branch: string, head: string) {
    // A plain REST DELETE cannot guard against a push between merge and cleanup.
    const dir = await mkdtemp(join(tmpdir(), "forge-desk-ref-"));
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    };
    const token = this.connection.tokenEnv
      ? process.env[this.connection.tokenEnv]
      : this.connection.token;
    if (token) {
      env.GIT_CONFIG_COUNT = "1";
      env.GIT_CONFIG_KEY_0 = "http.https://github.com/.extraHeader";
      env.GIT_CONFIG_VALUE_0 =
        "Authorization: Basic " +
        Buffer.from("x-access-token:" + token).toString("base64");
    }
    try {
      const git = (args: string[]) =>
        run("git", args, { cwd: dir, env, timeout: 25000 });
      await git(["init", "--bare", "--template="]);
      await git([
        "-c",
        "credential.helper=",
        ...(token ? [] : ["-c", "credential.helper=!gh auth git-credential"]),
        "push",
        "--no-verify",
        "--force-with-lease=refs/heads/" + branch + ":" + head,
        "https://github.com/" + this.repo + ".git",
        ":refs/heads/" + branch,
      ]);
    } catch {
      try {
        await this.req(
          "/git/ref/heads/" + branch.split("/").map(enc).join("/"),
        );
      } catch (e) {
        if (String(e).includes("HTTP 404")) return;
      }
      throw Error(
        "PR 已合并，源分支清理未完成。请检查分支是否已有新提交以及 daemon 的 Git 和 gh 凭据。",
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  async commentImage(name: string) {
    const file = await this.req(
      "/contents/images/" + enc(name) + "?ref=forge-desk-attachments",
    );
    const url = new URL(file.download_url);
    if (url.origin !== "https://raw.githubusercontent.com")
      throw Error("无法读取此图片。");
    return { url: url.href };
  }
  private async uploadCommentImage(
    cmd: Extract<Command, { op: "attach" }>,
    cwd?: string,
  ) {
    const repo = await this.req("");
    if (
      !repo.permissions?.push ||
      repo.archived ||
      !Number.isSafeInteger(repo.id)
    )
      throw Error("当前账号无法上传此仓库的评论图片。");
    const { bytes, filename } = await readAttachment(cmd, cwd);
    const b = Buffer.from(bytes);
    const mime =
      b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
        ? "image/png"
        : b.subarray(0, 3).toString("hex") === "ffd8ff"
          ? "image/jpeg"
          : ["GIF87a", "GIF89a"].includes(b.toString("ascii", 0, 6))
            ? "image/gif"
            : b.toString("ascii", 0, 4) === "RIFF" &&
                b.toString("ascii", 8, 12) === "WEBP"
              ? "image/webp"
              : "";
    if (!mime) throw Error("请选择 PNG、JPEG、GIF 或 WebP 图片。");
    const endpoint =
      "https://uploads.github.com/user-attachments/assets?" +
      new URLSearchParams({
        name: filename,
        content_type: mime,
        repository_id: String(repo.id),
      });
    let asset;
    if (this.connection.token || this.connection.tokenEnv) {
      const token = this.connection.tokenEnv
        ? process.env[this.connection.tokenEnv]
        : this.connection.token;
      if (!token) throw Error("GitHub 连接缺少凭据。");
      const response = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(25000),
        headers: {
          Authorization: "Bearer " + token,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/octet-stream",
          "User-Agent": "paseo-forge-desk",
        },
        body: b,
      });
      if (!response.ok)
        throw Error(
          "GitHub 官方附件服务拒绝上传（HTTP " +
            response.status +
            "），请核对令牌权限和凭据类型。",
        );
      asset = await response.json();
    } else {
      // gh sets the required Content-Length when --input names a regular file.
      const dir = await mkdtemp(join(tmpdir(), "forge-desk-upload-"));
      try {
        const file = join(dir, "image");
        await writeFile(file, b, { mode: 0o600 });
        const { stdout } = await run(
          "gh",
          [
            "api",
            "--hostname",
            "github.com",
            "-X",
            "POST",
            "-H",
            "Content-Type: application/octet-stream",
            "-H",
            "Accept: application/vnd.github+json",
            endpoint,
            "--input",
            file,
          ],
          { timeout: 25000 },
        );
        asset = JSON.parse(stdout);
      } catch (error) {
        const status = String((error as { stderr?: string }).stderr).match(
          /HTTP (\d{3})/,
        );
        throw Error(
          status
            ? "GitHub 官方附件上传失败（HTTP " + status[1] + "）。"
            : "GitHub 附件上传结果未知，请检查网络和 daemon 的 gh 登录。",
        );
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
    if (
      typeof asset?.url !== "string" ||
      !/^https:\/\/github\.com\/user-attachments\/assets\/[a-zA-Z0-9-]+$/.test(
        asset.url,
      )
    )
      throw Error("GitHub 未返回可用的官方附件链接。");
    return { url: asset.url };
  }
  async change(
    n: number,
    kind: Kind,
    cmd: Command,
    cwd?: string,
  ): Promise<{ id?: number; url?: string }> {
    if (
      cmd.op === "cancel-auto-merge" ||
      (cmd.op === "merge" && cmd.whenChecksSucceed)
    )
      throw Error("此预约操作仅支持 Forgejo。");
    if (cmd.op === "link-assets") throw Error("GitHub 附件使用官方链接。");
    const issue = "/issues/" + n,
      pr = "/pulls/" + n;
    if ("cid" in cmd) {
      const comment = await this.comment(n, cmd.cid);
      if (cmd.op === "link-images") {
        const additions = [...new Set(cmd.urls)]
          .filter((url) => !comment.body.includes("(" + url + ")"))
          .map((url) => "![图片](" + url + ")");
        if (additions.length)
          await this.req("/issues/comments/" + cmd.cid, "PATCH", {
            body: [comment.body, ...additions].filter(Boolean).join("\n\n"),
          });
        return {};
      }
      if ("updated" in cmd && cmd.updated && cmd.updated !== comment.updated)
        throw Error("评论已更新，请刷新。");
    }
    switch (cmd.op) {
      case "attach":
        return this.uploadCommentImage(cmd, cwd);
      case "create":
        return {
          id: (
            await this.req("/issues", "POST", {
              title: cmd.title,
              body: cmd.body,
            })
          ).number,
        };
      case "comment":
        return {
          id: (await this.req(issue + "/comments", "POST", { body: cmd.body }))
            .id,
        };
      case "edit":
        await this.req("/issues/comments/" + cmd.cid, "PATCH", {
          body: cmd.body,
        });
        break;
      case "delete":
        await this.req("/issues/comments/" + cmd.cid, "DELETE");
        break;
      case "state":
        await this.req(kind === "pull" ? pr : issue, "PATCH", {
          state: cmd.state,
        });
        break;
      case "assign":
        await this.req(issue, "PATCH", { milestone: cmd.milestone || null });
        break;
      case "milestone":
        return {
          id: (
            await this.req(
              "/milestones" + (cmd.id ? "/" + cmd.id : ""),
              cmd.id ? "PATCH" : "POST",
              {
                title: cmd.title,
                description: cmd.description,
                ...(cmd.due
                  ? { due_on: cmd.due + "T00:00:00Z" }
                  : cmd.id
                    ? { due_on: null }
                    : {}),
                state: cmd.state,
              },
            )
          ).number,
        };
      case "review":
        if ((await this.item(n, "pull")).head !== cmd.head)
          throw Error("PR 已更新，请刷新后提交审查。");
        await this.req(pr + "/reviews", "POST", {
          commit_id: cmd.head,
          event: cmd.verdict === "APPROVED" ? "APPROVE" : cmd.verdict,
          body: cmd.summary,
          comments: cmd.notes.map((r) => ({
            path: r.path,
            line: r.line || r.old,
            side: r.line ? "RIGHT" : "LEFT",
            body: r.body,
          })),
        });
        break;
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
      case "merge": {
        const cleanup = cmd.deleteSource
          ? await this.cleanupTarget(n, cmd.head)
          : undefined;
        if (cleanup?.reason) throw Error(cleanup.reason);
        if (!["squash", "merge", "rebase"].includes(cmd.method))
          throw Error("GitHub 不支持该合并方法。");
        const result = await this.req(pr + "/merge", "PUT", {
          sha: cmd.head,
          merge_method: cmd.method,
        });
        if (!result.merged) throw Error("GitHub 未合并此 PR，请刷新状态。");
        if (cleanup) await this.deleteMergedBranch(cleanup.branch, cmd.head);
        break;
      }
      case "react": {
        const endpoint = "/issues/comments/" + cmd.cid + "/reactions";
        if (!cmd.remove)
          await this.req(endpoint, "POST", { content: cmd.emoji });
        else {
          const login = await this.verifyLogin();
          for (let page = 1; ; page++) {
            const rows = await this.req(
              endpoint + "?content=" + enc(cmd.emoji) + "&" + paging(page, 100),
            );
            const own = rows.find((r: Row) => r.user.login === login);
            if (own) {
              await this.req(endpoint + "/" + own.id, "DELETE");
              break;
            }
            if (rows.length < 100) break;
          }
        }
        break;
      }
    }
    return {};
  }
}
