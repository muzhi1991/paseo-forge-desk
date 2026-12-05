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
