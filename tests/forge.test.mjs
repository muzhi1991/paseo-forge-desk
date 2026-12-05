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
        { id: "team", kind: "forgejo", url: "https://forge.example.org" },
      ],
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
  const result = await discover("workspace", dir);
  assert.equal(result.preferred.repo, "team/project");
  assert.equal(result.choices.length, 2);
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
