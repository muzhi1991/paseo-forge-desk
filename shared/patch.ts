import DiffMatchPatch from "./vendor/diff-match-patch/index.cjs";

export type Span = { text: string; changed: boolean };
export type Gap = {
  old: number;
  line: number;
  length?: number;
  local?: string[];
};
export type PatchRow = {
  text: string;
  old: number;
  line: number;
  spans?: Span[];
  gap?: Gap;
};

function tokens(text: string) {
  return (
    text.match(
      /[\p{Script=Han}]|(?:(?!\p{Script=Han})[\p{L}\p{N}_])+|\s+|./gu,
    ) ?? []
  );
}

// Forgejo services/gitdiff/highlightdiff.go applies both cleanups with edit cost 100.
const differ = new DiffMatchPatch();
differ.Diff_EditCost = 100;
// Bound Myers search on unrelated lines in the mobile UI. The engine first
// trims matching ends and can return a coarse replacement on timeout.
differ.Diff_Timeout = 0.012;

function highlight(a: PatchRow, b: PatchRow) {
  const edits = differ.diff_main(a.text.slice(1), b.text.slice(1), false);
  differ.diff_cleanupSemantic(edits);
  differ.diff_cleanupEfficiency(edits);
  if (!edits.some(([op]) => op === 0)) return;

  function spansFor(side: -1 | 1) {
    const spans: Span[] = [];
    for (const [op, text] of edits) {
      if (op !== 0 && op !== side) continue;
      // The JS port compares UTF-16 units. Keep each displayed glyph intact
      // when, for example, two emoji share their high surrogate.
      const previous = spans.at(-1);
      if (
        previous &&
        /[\uD800-\uDBFF]$/.test(previous.text) &&
        /^[\uDC00-\uDFFF]/.test(text)
      ) {
        const pair = previous.text.slice(-1) + text[0];
        previous.text = previous.text.slice(0, -1);
        if (!previous.text) spans.pop();
        spans.push({ text: pair, changed: true });
        if (text.length > 1)
          spans.push({ text: text.slice(1), changed: op !== 0 });
      } else {
        spans.push({ text, changed: op !== 0 });
      }
    }
    return spans;
  }
  a.spans = spansFor(-1);
  b.spans = spansFor(1);
}

// Match similar lines in source order when an edit also inserts/removes lines.
function highlightBlock(removed: PatchRow[], added: PatchRow[]) {
  const m = removed.length,
    n = added.length;
  if (!m || !n) return;
  if (m * n > 256 || m === n) {
    for (let i = 0; i < Math.min(m, n); i++) highlight(removed[i], added[i]);
    return;
  }
  function signature(row: PatchRow) {
    return new Set(tokens(row.text.slice(1, 2049)).filter((t) => t.trim()));
  }
  const left = removed.map(signature),
    right = added.map(signature);
  const stride = n + 1,
    scores = new Float32Array((m + 1) * stride);
  const direction = new Uint8Array(scores.length);
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      const k = i * stride + j;
      let common = 0;
      for (const token of left[i]) if (right[j].has(token)) common++;
      const similarity = (2 * common) / (left[i].size + right[j].size || 1);
      const pair = similarity >= 0.3 ? similarity + scores[k + stride + 1] : -1;
      const skipLeft = scores[k + stride],
        skipRight = scores[k + 1];
      if (pair >= Math.max(skipLeft, skipRight)) {
        scores[k] = pair;
        direction[k] = 1;
      } else if (skipLeft >= skipRight) {
        scores[k] = skipLeft;
        direction[k] = 2;
      } else scores[k] = skipRight;
    }
  }
  let i = 0,
    j = 0;
  while (i < m && j < n) {
    const step = direction[i * stride + j];
    if (step === 1) highlight(removed[i++], added[j++]);
    else if (step === 2) i++;
    else j++;
  }
}

export function patchRows(patch: string, complete = true): PatchRow[] {
  let old = 1,
    line = 1,
    inHunk = false;
  const out: PatchRow[] = [],
    removed: PatchRow[] = [],
    added: PatchRow[] = [];
  const flush = () => {
    highlightBlock(removed, added);
    removed.length = added.length = 0;
  };
  for (const text of patch.replace(/\n$/, "").split("\n")) {
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (h) {
      flush();
      const o = Number(h[1]) + (h[2] === "0" ? 1 : 0),
        n = Number(h[3]) + (h[4] === "0" ? 1 : 0);
      if (complete && n > line && n - line === o - old)
        out.push({
          text: "",
          old: 0,
          line: 0,
          gap: { old, line, length: n - line },
        });
      old = o;
      line = n;
      inHunk = true;
    }
    const row: PatchRow = { text, old: 0, line: 0 };
    if (inHunk && /^[ +\-]/.test(text)) {
      if (text[0] !== "+") row.old = old++;
      if (text[0] !== "-") row.line = line++;
    }
    if (row.old && text[0] === "-") {
      if (added.length) flush();
      removed.push(row);
    } else if (row.line && text[0] === "+") added.push(row);
    else flush();
    out.push(row);
  }
  flush();
  if (complete && inHunk && out.at(-1)?.text.startsWith(" "))
    out.push({ text: "", old: 0, line: 0, gap: { old, line } });
  // Some providers send wide-context patches. Keep three lines on each edge.
  const folded: PatchRow[] = [];
  for (let i = 0; i < out.length;) {
    let end = i;
    while (
      end < out.length &&
      out[end].old &&
      out[end].line &&
      out[end].text[0] === " "
    )
      end++;
    if (end - i > 8) {
      const first = out[i + 3],
        local = out.slice(i + 3, end - 3).map((v) => v.text.slice(1));
      folded.push(
        ...out.slice(i, i + 3),
        {
          text: "",
          old: 0,
          line: 0,
          gap: {
            old: first.old,
            line: first.line,
            length: local.length,
            local,
          },
        },
        ...out.slice(end - 3, end),
      );
      i = end;
    } else folded.push(out[i++]);
  }
  return folded;
}
