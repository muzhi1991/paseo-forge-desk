import assert from "node:assert/strict";
import test from "node:test";
import { matches } from "../server/config.ts";
import { filePatch } from "../server/forge.ts";
const conn = {
  url: "https://forge.example.org/git",
  sshHosts: ["ssh.example.org"],
};
test("repository discovery matches origin, instance path and SSH alias", () => {
  assert(
    matches("https://forge.example.org/git/team/repo.git", conn, "team/repo"),
  );
  assert(matches("git@ssh.example.org:team/repo.git", conn, "team/repo"));
  assert(
    !matches("https://unrelated.example.org/git/team/repo", conn, "team/repo"),
  );
  assert(!matches("https://forge.example.org/team/repo", conn, "team/repo"));
});
test("review selects the requested file even for a deletion", () => {
  const raw =
    "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/deleted b/deleted\n--- a/deleted\n+++ /dev/null\n@@ -1 +0,0 @@\n-gone\n";
  assert.match(filePatch(raw, "deleted", "").patch, /-gone/);
  assert.doesNotMatch(filePatch(raw, "a", "").patch, /-gone/);
  assert.equal(filePatch(raw, "missing", "").truncated, true);
});

test("quoted UTF-8 filenames work in unified diffs", () => {
  const path = "任务.md";
  const escaped =
    Array.from(Buffer.from("任务"), (b) => "\\" + b.toString(8)).join("") +
    ".md";
  const raw =
    'diff --git "a/' +
    escaped +
    '" "b/' +
    escaped +
    '"\n--- "a/' +
    escaped +
    '"\n+++ "b/' +
    escaped +
    '"\n@@ -1 +1 @@\n-a\n+b\n';
  assert.equal(filePatch(raw, path, "").truncated, false);
});

test("outdated review head prevents writing to the remote", async (t) => {
  const { Forge } = await import("../server/forge.ts");
  const f = new Forge({ ...conn, token: "dummy" }, "team/project");
  const methods = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    methods.push(init.method);
    return Response.json({
      number: 2,
      state: "open",
      title: "PR",
      head: { sha: "new" },
    });
  });
  await assert.rejects(
    f.change(2, "pull", {
      op: "review",
      head: "old",
      verdict: "COMMENT",
      summary: "review",
      notes: [],
    }),
    /新提交/,
  );
  assert.deepEqual(methods, ["GET"]);
});

test("number search keeps issue and pull request results separate", async (t) => {
  const { Forge } = await import("../server/forge.ts");
  const f = new Forge({ ...conn, token: "dummy" }, "team/project");
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      number: 7,
      state: "closed",
      title: "PR",
      pull_request: { merged: true },
    }),
  );
  assert.deepEqual(await f.list("issue", "closed", 1, "#7", 0), []);
  assert.equal((await f.list("pull", "closed", 1, "#7", 0))[0].state, "merged");
});

test("discover unlisted workspace repositories and prefer origin", async (t) => {
  const { discover, resolveTarget } = await import("../server/config.ts");
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { execFileSync } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "forge-desk-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "connections.json"),
    old = process.env.FORGE_DESK_CONFIG;
  process.env.FORGE_DESK_CONFIG = file;
  t.after(() => {
    if (old === undefined) delete process.env.FORGE_DESK_CONFIG;
    else process.env.FORGE_DESK_CONFIG = old;
  });
  await writeFile(
    file,
    JSON.stringify({
      connections: [
        {
          id: "team",
          kind: "forgejo",
          url: "https://forge.example.org",
          repositories: ["demo/test"],
          token: "dummy",
        },
      ],
      bindings: { bound: { connection: "team", repo: "private/bound" } },
    }),
  );
  const git = (...args) => execFileSync("git", ["-C", dir, ...args]);
  git("init", "-q");
  git("remote", "add", "origin", "https://forge.example.org/team/project.git");
  git(
    "remote",
    "add",
    "upstream",
    "git@forge.example.org:upstream/project.git",
  );
  await writeFile(
    join(dir, ".gitmodules"),
    [
      '[submodule "sibling"]',
      "path = libs/sibling",
      "url = ../library.git",
      '[submodule "other"]',
      "path = vendor/other",
      "url = git@forge.example.org:another/tools.git",
      '[submodule "external"]',
      "path = libs/ext",
      "url = https://other.example.org/org/ext.git",
    ].join("\n"),
  );
  const result = await discover("workspace", dir);
  assert.deepEqual(result.submodules.map((x) => x.repo).sort(), [
    "another/tools",
    "team/library",
  ]);
  assert.deepEqual(result.connections, ["team"]);
  assert.equal(
    (await resolveTarget("team", "another/repository", dir, "workspace", true))
      .id,
    "team",
  );
  await assert.rejects(
    resolveTarget("team", "../invalid", dir, "workspace", true),
  );
  const { searchRepositories } = await import("../server/config.ts");
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = new URL(url);
    assert.equal(u.pathname, "/api/v1/repos/search");
    assert.equal(u.searchParams.get("q"), "tool");
    assert.equal(u.searchParams.get("page"), "2");
    assert.equal(u.searchParams.get("private"), "true");
    return Response.json({ data: [{ full_name: "another/tools" }] });
  });
  assert.deepEqual(await searchRepositories("team", "tool", 2), [
    "another/tools",
  ]);

  assert.equal(result.preferred.repo, "team/project");
  assert.deepEqual(result.choices.map((x) => x.repo).sort(), [
    "team/project",
    "upstream/project",
  ]);
  assert.deepEqual((await discover("workspace")).choices, []);
  assert.equal((await discover("bound")).preferred.repo, "private/bound");
  assert.equal(
    (await resolveTarget("team", "private/bound", undefined, "bound")).id,
    "team",
  );
  await assert.rejects(
    resolveTarget("team", "private/bound", undefined, "workspace"),
  );
  assert.equal((await resolveTarget("team", "team/project", dir)).id, "team");
  await assert.rejects(resolveTarget("team", "other/project", dir));
  git("remote", "rename", "origin", "fork");
  assert.equal((await discover("workspace", dir)).preferred, null);
});

test("timeline links attachment metadata by comment ID and retains fallback for unseen comments", async (t) => {
  const { Forge } = await import("../server/forge.ts");
  const f = new Forge({ ...conn, token: "dummy" }, "team/project");
  t.mock.method(globalThis, "fetch", async (url) =>
    Response.json(
      String(url).includes("/timeline?")
        ? [1, 2, 3].map((id) => ({ type: "comment", id }))
        : [
            {
              id: 2,
              assets: [
                {
                  id: 7,
                  name: "sample.txt",
                  browser_download_url:
                    "https://forge.example.org/attachments/7",
                },
              ],
            },
            { id: 1, assets: null },
          ],
    ),
  );
  const [empty, withFile, unknown] = await f.timeline(1, 1);
  assert.deepEqual(empty.attachments, []);
  assert.equal(withFile.attachments[0].name, "sample.txt");
  assert.equal(unknown.attachments, undefined);
});

test("thread links only route exact supported repository pages", async () => {
  const { itemLink } = await import("../shared/links.ts");
  const repo = "https://forge.example.org:8123/git/team/project",
    page = repo + "/issues/17";
  assert.deepEqual(itemLink("../pulls/29", repo, page), {
    n: 29,
    kind: "pull",
    view: "discussion",
  });
  assert.deepEqual(itemLink("/git/team/project/pulls/29/files", repo, page), {
    n: 29,
    kind: "pull",
    view: "files",
  });
  assert.deepEqual(itemLink(repo + "/issues/17/", repo, page), {
    n: 17,
    kind: "issue",
    view: "discussion",
  });
  for (const [url, n, kind] of [
    ["#issuecomment-5", 17, "issue"],
    [repo + "/pulls/29#issuecomment-5", 29, "pull"],
  ]) {
    assert.deepEqual(itemLink(url, repo, page), {
      n,
      kind,
      view: "discussion",
      commentId: 5,
    });
  }
  for (const url of [
    repo + "/pulls/29/files#issuecomment-5",
    repo + "/issues/17#issuecomment-0",
    repo + "/issues/17#discussion_r5",
    repo + "/issues/17?filter=x",
    repo + "2/pulls/29",
    "https://forge.example.org/git/team/project/issues/17",
    "https://elsewhere.example.org/issues/17",
    "javascript:alert(1)",
    repo + "/commit/abc",
    repo + "/issues/0",
  ])
    assert.equal(itemLink(url, repo, page), null);
});

test("a numeric issue reference can open a PR with review metadata", async (t) => {
  const { Forge } = await import("../server/forge.ts");
  const f = new Forge({ ...conn, token: "dummy" }, "team/project");
  const paths = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(url).pathname;
    paths.push(path);
    return Response.json(
      path.endsWith("/issues/29")
        ? { number: 29, pull_request: {} }
        : { number: 29, title: "Review", state: "open", head: { sha: "abc" } },
    );
  });
  const item = await f.item(29, "issue");
  assert.equal(item.kind, "pull");
  assert.equal(item.head, "abc");
  assert.ok(paths[1].endsWith("/pulls/29"));
});

test("a deep comment link reads one comment and verifies its parent", async (t) => {
  const { Forge } = await import("../server/forge.ts");
  const f = new Forge({ ...conn, token: "dummy" }, "team/project");
  const web = conn.url + "/team/project",
    api = conn.url + "/api/v1/repos/team/project";
  const row = {
    id: 99,
    issue_url: api + "/issues/28",
    html_url: web + "/pulls/28#issuecomment-99",
    body: "reply",
    user: { login: "bot" },
    assets: [],
  };
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(String(url));
    return Response.json(row);
  });
  const result = await f.comment(28, 99);
  assert.deepEqual(calls, [api + "/issues/comments/99"]);
  assert.equal(result.commentId, 99);
  assert.deepEqual(result.attachments, []);
  await assert.rejects(f.comment(27, 99), /当前条目/);
  row.issue_url = "";
  assert.equal((await f.comment(28, 99)).url, row.html_url);
  row.html_url = web + "/pulls/28#issuecomment-999";
  await assert.rejects(f.comment(28, 99), /当前条目/);
});

test("locating a comment seeks a timeline page using creation time and ID, including ties", async (t) => {
  const { Forge } = await import("../server/forge.ts");
  const repo = "team/project",
    f = new Forge({ ...conn, token: "dummy" }, repo);
  const at = "2026-01-01T00:00:00Z",
    cid = 2507,
    pages = [];
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/issues/comments/" + cid))
      return Response.json({
        id: cid,
        issue_url: conn.url + "/api/v1/repos/" + repo + "/issues/8",
        created_at: at,
      });
    assert(url.pathname.endsWith("/issues/8/timeline"));
    assert.equal(url.searchParams.get("limit"), "20");
    const page = Number(url.searchParams.get("page"));
    pages.push(page);
    return Response.json(
      page > 130
        ? []
        : Array.from({ length: 20 }, (_, i) => ({
            id: (page - 1) * 20 + i + 1,
            type: "comment",
            assets: [],
            created_at: at,
          })),
    );
  });
  const pivot = await f.timelineAnchor(8, cid);
  assert.equal(pivot.page, 126);
  assert(pivot.rows.some((e) => e.commentId === cid));
  assert(pages.length < 18);
});

test("timeline folds preserve individual entries and require consecutive matches", async () => {
  const { groupActivity } = await import("../shared/timeline.ts");
  const a = { type: "comment", author: "dev", body: "same", commentId: 1 },
    b = { ...a, commentId: 2 },
    c = { ...a, body: "other" },
    d = { ...a, author: "another" };
  assert.deepEqual(
    groupActivity([a, b, c, a, d]).map((g) => g.length),
    [2, 1, 1, 1],
  );
});

test("commit references use the source repository, display a short SHA and retain the full permalink", async (t) => {
  const { Forge } = await import("../server/forge.ts");
  const f = new Forge({ ...conn, token: "dummy" }, "team/project");
  const sha = "a".repeat(40),
    path = "/git/other/repo/commit/" + sha;
  const rows = [
    "<a href='" + path + "'>Fix A &amp; B</a>",
    "",
    "<a href='https://elsewhere.example" + path + "'>untrusted</a>",
  ].map((body, id) => ({ type: "commit_ref", id, body, ref_commit_sha: sha }));
  t.mock.method(globalThis, "fetch", async () => Response.json(rows));
  const [source, plain, foreign] = await f.timeline(1, 1);
  assert.equal(source.target, "aaaaaaaa · Fix A & B");
  assert.equal(source.targetUrl, "https://forge.example.org" + path);
  assert.equal(plain.target, "aaaaaaaa");
  assert.equal(plain.targetUrl, conn.url + "/team/project/commit/" + sha);
  assert.equal(foreign.targetUrl, plain.targetUrl);
});

test("Forge tab counts read filtered pagination totals rather than the page size", async (t) => {
  const { Forge } = await import("../server/forge.ts");
  const f = new Forge({ ...conn, token: "fixture" }, "o/r");
  t.mock.method(globalThis, "fetch", async (url) => {
    const p = new URL(url).searchParams;
    assert.equal(p.get("limit"), "1");
    assert.equal(p.get("q"), "retry");
    assert.equal(p.get("milestones"), "7");
    assert.equal(p.get("state"), "open");
    return Response.json([{}], {
      headers: { "x-total-count": p.get("type") === "pulls" ? "103" : "34" },
    });
  });
  assert.deepEqual(await f.counts("open", "retry", 7), {
    issue: 34,
    pull: 103,
  });
});
