import assert from "node:assert/strict";
import test from "node:test";
import { patchRows } from "../shared/patch.ts";
import { Forge } from "../server/forge.ts";

test("replacement spans preserve source text and isolate two separate edits", () => {
  const middle = " unmodified expression ".repeat(6);
  const rows = patchRows(`@@ -3 +3 @@\n-费用${middle}3;\n+税用${middle}5;`);
  const changes = rows.filter((r) => r.spans);
  assert.deepEqual(
    changes.map((r) => r.spans.filter((s) => s.changed).map((s) => s.text)),
    [
      ["费", "3"],
      ["税", "5"],
    ],
  );
  for (const row of changes)
    assert.equal(row.spans.map((s) => s.text).join(""), row.text.slice(1));
});

test("omitted unchanged lines carry both coordinates across insertions", () => {
  const patch = "@@ -2,0 +3 @@\n+insert\n@@ -8 +9 @@\n-before\n+after";
  const rows = patchRows(patch);
  assert.deepEqual(
    rows.filter((r) => r.gap).map((r) => r.gap),
    [
      { old: 1, line: 1, length: 2 },
      { old: 3, line: 4, length: 5 },
    ],
  );
  assert.deepEqual(
    rows.filter((r) => r.line || r.old).map((r) => [r.old, r.line]),
    [
      [0, 3],
      [8, 0],
      [0, 9],
    ],
  );
  assert.equal(
    patchRows(patch, false).some((r) => r.gap),
    false,
  );
});

test("wide context can expand from the patch without another file read", () => {
  const rows = patchRows(
    "@@ -1,11 +1,11 @@\n" +
      Array.from({ length: 10 }, (_, i) => " L" + i).join("\n") +
      "\n-a\n+b",
  );
  assert.deepEqual(rows.find((r) => r.gap)?.gap, {
    old: 4,
    line: 4,
    length: 4,
    local: ["L3", "L4", "L5", "L6"],
  });
});

test("context reads a slice at the reviewed revision and rejects stale revisions", async (t) => {
  const head = "a".repeat(40);
  const forge = new Forge(
    { url: "https://forge.example.org", token: "dummy" },
    "team/project",
  );
  const reads = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const u = new URL(url);
    if (u.pathname.includes("/raw/")) {
      reads.push(u);
      return new Response("one\r\ntwo\r\nthree\r\n");
    }
    return Response.json({ number: 1, head: { sha: head } });
  });
  assert.deepEqual(await forge.contextLines(1, "a b/file.ts", head, 2, 1), {
    lines: ["two"],
    more: true,
  });
  assert.deepEqual(await forge.contextLines(1, "a b/file.ts", head, 3, 5), {
    lines: ["three"],
    more: false,
  });
  assert.match(reads[0].pathname, /\/raw\/a%20b\/file\.ts$/);
  assert.equal(reads[0].searchParams.get("ref"), head);
  await assert.rejects(forge.contextLines(1, "file.ts", "stale", 1, 1), /刷新/);
  await assert.rejects(forge.contextLines(1, "../file.ts", head, 1, 1), /路径/);
});

test("a new line before a replacement does not offset the word highlight", () => {
  const rows = patchRows(
    "@@ -1 +1,2 @@\n-return limit + 5;\n+log(event);\n+return limit + 9;",
  );
  assert.equal(rows[2].spans, undefined);
  assert.deepEqual(
    rows[3].spans.filter((s) => s.changed).map((s) => s.text),
    ["9"],
  );
});

test("sequential file reads reuse the PR diff and check the revision on cache hits", async (t) => {
  const forge = new Forge(
    { url: "https://forge.example.org", token: "dummy" },
    "team/index-test",
  );
  let head = "first",
    downloads = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (!new URL(url).pathname.endsWith(".diff"))
      return Response.json({ number: 7, head: { sha: head } });
    downloads++;
    return new Response(
      ["a", "b"]
        .map(
          (path) =>
            "diff --git a/" +
            path +
            " b/" +
            path +
            "\n--- a/" +
            path +
            "\n+++ b/" +
            path +
            "\n@@ -1 +1 @@\n-original\n+" +
            path +
            "\n",
        )
        .join(""),
    );
  });
  assert.match((await forge.diff(7, "a", "", head)).patch, /\+a\n/);
  assert.match((await forge.diff(7, "b", "", head)).patch, /\+b\n/);
  assert.equal(downloads, 1);
  head = "next";
  await assert.rejects(forge.diff(7, "a", "", "first"), /刷新/);
  assert.equal(downloads, 1);
});

test("long CJK replacements highlight the edited phrase on both sides", () => {
  const prefix = "这是一段用于验证中文行内差异的公共前文。".repeat(8) + "“";
  const suffix = "，下文在本次修改中保持一致。".repeat(8);
  const before = "甲方交付清单”";
  const after = "乙方验收及交付清单”（含附录和补充材料）";
  for (const repeats of [1, 30]) {
    const left = prefix.repeat(repeats),
      right = suffix.repeat(repeats);
    const rows = patchRows(
      `@@ -1 +1 @@\n-${left}${before}${right}\n+${left}${after}${right}`,
    );
    for (const [row, phrase] of [
      [rows[1], before],
      [rows[2], after],
    ]) {
      assert.deepEqual(row.spans, [
        { text: left, changed: false },
        { text: phrase, changed: true },
        { text: right, changed: false },
      ]);
    }
  }
});

test("adjacent emoji replacements render whole code points", () => {
  const rows = patchRows("@@ -1 +1 @@\n-old 😀 end\n+old 😃 end");
  for (const [row, emoji] of [
    [rows[1], "😀"],
    [rows[2], "😃"],
  ]) {
    assert.equal(
      row.spans
        .filter((s) => s.changed)
        .map((s) => s.text)
        .join(""),
      emoji,
    );
  }
});
