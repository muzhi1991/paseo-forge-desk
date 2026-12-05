import test from "node:test";
import assert from "node:assert/strict";
import {
  readingLayout,
  readingRange,
  readingMark,
} from "../shared/readingWindow.ts";

test("deep viewport only includes nearby blocks", () => {
  const keys = Array.from({ length: 300 }, (_, i) => String(i));
  const layout = readingLayout(keys, 100, 10, () => 90);
  assert.deepEqual(readingRange(layout, 15120, 760), { first: 147, end: 162 });
  assert.equal(readingMark(layout, 80), null);
  assert.equal(readingMark(layout, layout.end), null);
  assert.deepEqual(readingRange(layout, layout.end + 400, 760), {
    first: 300,
    end: 300,
  });
});

test("stable block offsets retain the same reading position after a prepend or late resize", () => {
  const before = readingLayout(["a", "b"], 50, 10, () => 120);
  const mark = readingMark(before, 212);
  assert.deepEqual(mark, { key: "b", within: 32 });
  const after = readingLayout(["prior", "a", "b"], 50, 10, (k) =>
    k === "a" ? 230 : 120,
  );
  const y = after.offsets.get(mark.key) + mark.within;
  assert.equal(y - 212, 240);
  assert.deepEqual(readingMark(after, y), mark);
});
