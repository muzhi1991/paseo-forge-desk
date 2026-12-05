export type ReadingMark = { key: string; within: number };
export function readingLayout(
  keys: string[],
  origin: number,
  gap: number,
  height: (key: string) => number,
) {
  const offsets = new Map<string, number>(),
    starts: number[] = [];
  let end = origin;
  for (const key of keys) {
    starts.push(end);
    offsets.set(key, end);
    end += height(key) + gap;
  }
  return { keys, offsets, starts, end: keys.length ? end - gap : origin };
}
type Layout = ReturnType<typeof readingLayout>;
function indexAt(starts: number[], y: number) {
  let lo = 0,
    hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid] <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
export function readingMark(layout: Layout, y: number): ReadingMark | null {
  const i = indexAt(layout.starts, y);
  if (i < 0 || y >= layout.end) return null;
  return { key: layout.keys[i], within: y - layout.starts[i] };
}
export function readingRange(layout: Layout, y: number, height: number) {
  return {
    first:
      y - 320 >= layout.end
        ? layout.keys.length
        : Math.max(0, indexAt(layout.starts, y - 320)),
    end: indexAt(layout.starts, y + height + 320) + 1,
  };
}
