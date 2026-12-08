import test from "node:test";
import assert from "node:assert/strict";
import { GitHub } from "../server/github.ts";
import { itemLink } from "../shared/links.ts";
const config = {
  kind: "github",
  id: "github",
  url: "https://github.com",
  token: "fixture",
};
test("GitHub credential and repository boundaries", async (t) => {
  assert.throws(
    () => new GitHub({ ...config, url: "https://elsewhere.example" }, "o/r"),
  );
  const f = new GitHub(config, "o/r");
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "https://api.github.com/repos/o/r/issues/comments/123");
    return Response.json({
      issue_url: "https://api.github.com/repos/o/r/issues/2",
      id: 123,
    });
  });
  await assert.rejects(
    f.change(3, "issue", { op: "delete", cid: 123, updated: "" }),
    /不属于/,
  );
  assert.deepEqual(
    itemLink(
      "https://github.com/o/r/pull/4#issuecomment-123",
      "https://github.com/o/r",
    ),
    { kind: "pull", n: 4, view: "discussion", commentId: 123 },
  );
});
test("GitHub uses milestone numbers and protects the reviewed revision", async (t) => {
  const f = new GitHub(config, "o/r");
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.method, "GET");
    return Response.json({
      number: 4,
      head: { sha: "new", ref: "work" },
      base: { ref: "main" },
      milestone: { id: 170, number: 3, title: "v1" },
      state: "closed",
      merged_at: "2025-01-01",
      title: "PR",
    });
  });
  const item = await f.item(4, "pull");
  assert.equal(item.milestone, 3);
  assert.equal(item.state, "merged");
  await assert.rejects(
    f.change(4, "pull", {
      op: "review",
      head: "old",
      verdict: "COMMENT",
      summary: "ok",
      notes: [],
    }),
    /已更新/,
  );
});

test("GitHub comment images go only to official user-attachments; linking edits only the comment", async (t) => {
  const f = new GitHub(config, "o/r"),
    asset = "https://github.com/user-attachments/assets/abc-123";
  let body = "hello";
  const writes = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    const u = new URL(url);
    if (opts.method === "GET" && u.pathname === "/repos/o/r/issues/comments/5")
      return Response.json({
        id: 5,
        issue_url: "https://api.github.com/repos/o/r/issues/2",
        body,
      });
    if (opts.method === "GET" && u.pathname === "/repos/o/r")
      return Response.json({ id: 42, permissions: { push: true } });
    writes.push([opts.method, u.host, u.pathname]);
    if (u.host === "uploads.github.com") {
      assert.equal(u.searchParams.get("repository_id"), "42");
      return Response.json({ url: asset });
    }
    if (
      opts.method === "PATCH" &&
      u.pathname === "/repos/o/r/issues/comments/5"
    ) {
      body = JSON.parse(opts.body).body;
      return Response.json({});
    }
    throw Error("Unexpected endpoint");
  });
  const result = await f.change(2, "issue", {
    op: "attach",
    cid: 5,
    file: "photo.png",
    base64: "iVBORw0KGgo=",
  });
  assert.equal(result.url, asset);
  for (let i = 0; i < 2; i++)
    await f.change(2, "issue", { op: "link-images", cid: 5, urls: [asset] });
  assert.deepEqual(writes, [
    ["POST", "uploads.github.com", "/user-attachments/assets"],
    ["PATCH", "api.github.com", "/repos/o/r/issues/comments/5"],
  ]);
  assert(body.includes(asset));
});

test("GitHub private image URLs must point to the GitHub raw content host", async (t) => {
  const f = new GitHub(config, "o/r");
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ download_url: "https://example.org/untrusted" }),
  );
  await assert.rejects(f.commentImage("abc.png"), /无法读取/);
});

test("tab counts use GitHub's complete filtered total, including merged PRs in closed", async (t) => {
  const f = new GitHub(config, "o/r");
  let incomplete = false;
  t.mock.method(globalThis, "fetch", async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/milestones/7"))
      return Response.json({ title: "Next release" });
    assert.equal(parsed.searchParams.get("per_page"), "1");
    assert.equal(
      parsed.searchParams.get("q"),
      'repo:o/r is:pr is:closed milestone:"Next release" in:title "retry"',
    );
    return Response.json({
      total_count: 54,
      incomplete_results: incomplete,
      items: [{}],
    });
  });
  assert.equal(await f.count("pull", "closed", "retry", 7), 54);
  incomplete = true;
  assert.equal(await f.count("pull", "closed", "retry", 7), null);
});

test("repository totals count merged PRs and issues separately without the search index", async (t) => {
  const f = new GitHub(config, "o/r");
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(new URL(url).pathname, "/graphql");
    assert.deepEqual(JSON.parse(init.body).variables, {
      owner: "o",
      name: "r",
      issues: ["CLOSED"],
      pulls: ["CLOSED", "MERGED"],
    });
    return Response.json({
      data: {
        repository: {
          issues: { totalCount: 0 },
          pullRequests: { totalCount: 55 },
        },
      },
    });
  });
  assert.deepEqual(await f.counts("closed", "", 0), { issue: 0, pull: 55 });
});
