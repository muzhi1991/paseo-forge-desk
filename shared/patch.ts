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

function append(out: Span[], text: string, changed: boolean) {
  const last = out.at(-1);
  if (last && last.changed === changed) last.text += text;
  else out.push({ text, changed });
}

// Long unrelated lines retain their line tint; bound the LCS work per pair.
function highlight(a: PatchRow, b: PatchRow) {
  if (a.text.length > 2048 || b.text.length > 2048) return;
  const x = tokens(a.text.slice(1)),
    y = tokens(b.text.slice(1)),
    stride = y.length + 1;
  if (!x.length || !y.length || x.length * y.length > 8000) return;
  const table = new Uint16Array((x.length + 1) * stride);
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--) {
      const k = i * stride + j;
      table[k] =
        x[i] === y[j]
          ? 1 + table[k + stride + 1]
          : Math.max(table[k + stride], table[k + 1]);
    }
  const left: Span[] = [],
    right: Span[] = [];
  let i = 0,
    j = 0,
    common = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      common += x[i].trim().length;
      append(left, x[i++], false);
      append(right, y[j++], false);
    } else if (
      i < x.length &&
      (j === y.length ||
        table[(i + 1) * stride + j] >= table[i * stride + j + 1])
    )
      append(left, x[i++], true);
    else append(right, y[j++], true);
  }
  if (common >= Math.min(a.text.length, b.text.length) * 0.16) {
    a.spans = left;
    b.spans = right;
  }
}

// Match similar lines in source order when an edit also inserts/removes lines.
function highlightBlock(removed: PatchRow[], added: PatchRow[]) {
  const m = removed.length,
    n = added.length;
  if (!m || !n) return;
  if (m * n > 256 || (m === 1 && n === 1)) {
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
