import test from "node:test";
import assert from "node:assert/strict";
import { Forge } from "../server/forge.ts";
import { itemLink } from "../shared/links.ts";
const root = "https://forge.example.org",
  repo = "team/project";
const forge = new Forge({ url: root, token: "fixture" }, repo);
const ids = Array.from({ length: 5 }, (_, i) => String(i + 1).repeat(40));
test("push events resolve exactly the recorded revisions, in order", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.includes("/timeline?"))
      return Response.json([
        {
          id: 1,
          type: "pull_push",
          body: JSON.stringify({ commit_ids: ids, is_force_push: false }),
        },
      ]);
    const sha = new URL(url).pathname.split("/").at(-1);
    return Response.json({
      sha,
      html_url: root + "/commit/" + sha,
      commit: {
        message: "subject " + ids.indexOf(sha) + "\nbody",
        author: { name: "Sam" },
      },
    });
  });
  const [e] = await forge.timeline(1, 1);
  assert.deepEqual(e.push, { ids, force: false });
  const rows = await forge.pushed(e.push.ids);
  assert.deepEqual(
    rows.map((r) => r.subject),
    ids.map((_, i) => "subject " + i),
  );
  assert.equal(rows[0].author, "Sam");
});
test("only the reviewed open and mergeable head is sent to the merge endpoint", async (t) => {
  let draft = false,
    merged = false,
    mergeable = true;
  const sent = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (init.method === "POST") {
      sent.push([new URL(url).pathname, JSON.parse(init.body)]);
      return new Response(null, { status: 204 });
    }
    return Response.json({
      number: 3,
      head: { sha: ids[0] },
      state: "open",
      draft,
      merged,
      mergeable,
    });
  });
  const cmd = { op: "merge", head: ids[0], method: "squash" };
  await assert.rejects(forge.change(3, "issue", cmd));
  await assert.rejects(forge.change(3, "pull", { ...cmd, head: ids[1] }));
  draft = true;
  await assert.rejects(forge.change(3, "pull", cmd));
  draft = false;
  merged = true;
  await assert.rejects(forge.change(3, "pull", cmd));
  merged = false;
  mergeable = false;
  await assert.rejects(forge.change(3, "pull", cmd));
  mergeable = true;
  await forge.change(3, "pull", cmd);
  assert.deepEqual(sent, [
    [
      "/api/v1/repos/team/project/pulls/3/merge",
      { Do: "squash", head_commit_id: ids[0] },
    ],
  ]);
});
test("PR commits links open the internal tab, issue paths and file anchors keep their existing behavior", () => {
  assert.equal(
    itemLink(root + "/" + repo + "/pulls/3/commits", root + "/" + repo)?.view,
    "commits",
  );
  assert.equal(
    itemLink(root + "/" + repo + "/issues/3/commits", root + "/" + repo),
    null,
  );
});

test("branch cleanup checks the fork source, refuses protected/default heads, and reports a partial merge", async (t) => {
  let protectedBranch = true,
    defaultBranch = "main",
    merged = false,
    failCleanup = false;
  const posts = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    if (path.endsWith("/merge")) {
      posts.push(JSON.parse(init.body));
      if (failCleanup) {
        merged = true;
        return new Response("", { status: 403 });
      }
      return new Response(null, { status: 204 });
    }
    if (path.includes("/branches/")) {
      assert.equal(path, "/api/v1/repos/fork/project/branches/feat/change");
      return Response.json({
        protected: protectedBranch,
        commit: { id: ids[0] },
      });
    }
    return Response.json({
      number: 7,
      state: "open",
      merged,
      mergeable: true,
      head: {
        ref: "feat/change",
        sha: ids[0],
        repo: {
          full_name: "fork/project",
          default_branch: defaultBranch,
          permissions: { push: true },
        },
      },
      base: { ref: "main" },
    });
  });
  const cmd = {
    op: "merge",
    method: "merge",
    head: ids[0],
    deleteSource: true,
  };
  assert.match((await forge.branchCleanup(7, ids[0])).reason, /受保护/);
  await assert.rejects(forge.change(7, "pull", cmd), /受保护/);
  protectedBranch = false;
  defaultBranch = "feat/change";
  await assert.rejects(forge.change(7, "pull", cmd), /默认分支/);
  assert.equal(posts.length, 0);
  defaultBranch = "main";
  await forge.change(7, "pull", cmd);
  assert.deepEqual(posts, [
    { Do: "merge", head_commit_id: ids[0], delete_branch_after_merge: true },
  ]);
  failCleanup = true;
  await assert.rejects(forge.change(7, "pull", cmd), /PR 已合并/);
});

test("a merge conflict is distinguished from a stale head", async (t) => {
  let response = { StdOut: "CONFLICT (content): Merge conflict", StdErr: "" };
  t.mock.method(globalThis, "fetch", async (_, init) =>
    init.method === "POST"
      ? Response.json(response, { status: 409 })
      : Response.json({
          number: 3,
          state: "open",
          mergeable: true,
          head: { sha: ids[0] },
        }),
  );
  const cmd = { op: "merge", method: "merge", head: ids[0] };
  await assert.rejects(forge.change(3, "pull", cmd), /存在内容冲突/);
  response = { message: "head out of date" };
  await assert.rejects(forge.change(3, "pull", cmd), /已有新提交/);
});

test("commit links retain repository boundaries, filters and anchored web links", async () => {
  const { commitLink } = await import("../shared/links.ts"),
    base = root + "/" + repo;
  assert.deepEqual(commitLink(base + "/commit/" + ids[0], base), {
    sha: ids[0],
    pull: null,
  });
  for (const path of ["pull", "pulls"])
    assert.deepEqual(
      commitLink(base + "/" + path + "/37/commits/" + ids[0], base),
      { sha: ids[0], pull: 37 },
    );
  for (const url of [
    root + "/other/repo/commit/" + ids[0],
    base + "/commit/" + ids[0] + "#diff-1",
    base + "/commit/" + ids[0] + "?diff=split",
    base + "/commit/main",
  ])
    assert.equal(commitLink(url, base), null);
});
test("historical files, hunks and expanded context all use the chosen revision", async (t) => {
  const urls = [];
  const raw = [
    "diff --git a/old.ts b/new.ts",
    "similarity index 60%",
    "rename from old.ts",
    "rename to new.ts",
    "--- a/old.ts",
    "+++ b/new.ts",
    "@@ -2 +2 @@",
    "-before",
    "+after",
    "diff --git a/space name.png b/space name.png",
    "Binary files a/space name.png and b/space name.png differ",
    "",
  ].join("\n");
  t.mock.method(globalThis, "fetch", async (url) => {
    urls.push(String(url));
    return new Response(
      String(url).includes("/raw/") ? "unchanged\nafter\n" : raw,
    );
  });
  const files = await forge.files(2, 1, ids[1]);
  assert.deepEqual(files, [
    { path: "new.ts", previous: "old.ts", added: 1, deleted: 1 },
    { path: "space name.png", previous: "", added: 0, deleted: 0 },
  ]);
  assert.deepEqual(await forge.files(2, 2, ids[1]), []);
  assert.match(
    (await forge.diff(2, "new.ts", "old.ts", ids[4], ids[1])).patch,
    /\+after/,
  );
  assert.deepEqual(
    (await forge.contextLines(2, "new.ts", ids[4], 1, 1, ids[1])).lines,
    ["unchanged"],
  );
  assert.equal(urls.length, 2);
  assert.ok(urls[0].endsWith("/git/commits/" + ids[1] + ".diff"));
  assert.ok(urls[1].endsWith("/raw/new.ts?ref=" + ids[1]));
});

test("Forge resolves an ordinary issue commit by checking related PR membership", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith("/pull")) return new Response(null, { status: 404 });
    if (url.includes("/pulls?")) return Response.json([]);
    assert.match(url, /\/pulls\/17\/commits\?/);
    return Response.json([{ sha: ids[0], commit: { message: "test" } }]);
  });
  assert.equal(await forge.commitPull(ids[0], [17]), 17);
  assert.equal(await forge.commitPull(ids[1], [17]), null);
});

test("remove WIP from an open PR edits only its title and checks the current title", async (t) => {
  const { withoutWipPrefix } = await import("../shared/wip.ts");
  assert.equal(withoutWipPrefix("WIP：修复 WIP: 测试"), "修复 WIP: 测试");
  assert.equal(withoutWipPrefix("[wip] Fix"), "Fix");
  assert.equal(withoutWipPrefix("Keep WIP: example"), null);
  const writes = [];
  let title = "WIP: Fix WIP: text";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.match(url, /\/pulls\/3$/);
    if (init.method === "PATCH") {
      const body = JSON.parse(init.body);
      writes.push(body);
      title = body.title;
    } else assert.equal(init.method, "GET");
    return Response.json({ title, state: "open" });
  });
  const cmd = { op: "remove-wip", title };
  await assert.rejects(
    forge.change(3, "pull", { ...cmd, title: "WIP: stale" }),
    /已变更/,
  );
  await forge.change(3, "pull", cmd);
  await forge.change(3, "pull", cmd);
  assert.deepEqual(writes, [{ title: "Fix WIP: text" }]);
});

test("Forgejo schedules and cancels server-side auto-merge on the reviewed head", async (t) => {
  const f = new Forge({ kind: "forgejo", url: root, token: "fixture" }, repo);
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (init.method === "GET")
      return Response.json({
        number: 3,
        state: "open",
        head: { sha: ids[0] },
        mergeable: true,
      });
    assert.ok(url.endsWith("/pulls/3/merge"));
    calls.push([init.method, init.body && JSON.parse(init.body)]);
    return new Response(null, { status: init.method === "POST" ? 201 : 204 });
  });
  const cmd = {
    op: "merge",
    head: ids[0],
    method: "squash",
    whenChecksSucceed: true,
  };
  await f.change(3, "pull", cmd);
  await assert.rejects(
    f.change(3, "pull", { op: "cancel-auto-merge", head: ids[1] }),
  );
  await f.change(3, "pull", { op: "cancel-auto-merge", head: ids[0] });
  assert.deepEqual(calls, [
    [
      "POST",
      { Do: "squash", head_commit_id: ids[0], merge_when_checks_succeed: true },
    ],
    ["DELETE", undefined],
  ]);
});
