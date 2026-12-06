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

test("GitHub rejects non-image bytes before making an attachment commit", async (t) => {
  const f = new GitHub(config, "o/r");
  const http = t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.method, "GET");
    return Response.json({
      id: 5,
      issue_url: "https://api.github.com/repos/o/r/issues/2",
    });
  });
  await assert.rejects(
    f.change(2, "issue", {
      op: "attach",
      cid: 5,
      file: "wrong.png",
      base64: Buffer.from("not an image").toString("base64"),
    }),
    /PNG/,
  );
  assert.equal(http.mock.callCount(), 1);
});

test("GitHub private image URLs must point to the GitHub raw content host", async (t) => {
  const f = new GitHub(config, "o/r");
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ download_url: "https://example.org/untrusted" }),
  );
  await assert.rejects(f.commentImage("abc.png"), /无法读取/);
});
