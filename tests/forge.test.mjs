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
