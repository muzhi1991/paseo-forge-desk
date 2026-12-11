type Row = Record<string, any>;
const state = (row: Row): string => row.conclusion || row.status || "unknown";
export function runInfo(row: Row) {
  return {
    id: row.id,
    number: row.run_number || row.index_in_repo || row.id,
    title:
      row.display_title ||
      row.title ||
      row.name ||
      row.workflow_id?.toString() ||
      "Workflow",
    workflow: row.name || String(row.workflow_id ?? ""),
    state: state(row),
    branch: row.head_branch || row.prettyref || "",
    sha: row.head_sha || row.commit_sha || "",
    event: row.event || "",
    actor: row.actor?.login || row.trigger_user?.login || "",
    at: row.created_at || row.created || "",
    url: row.html_url || "",
  };
}
export function jobInfo(row: Row) {
  return {
    id: row.id,
    name: row.name,
    state: state(row),
    steps: (row.steps ?? []).map((s: Row) => ({
      name: s.name,
      state: state(s),
    })),
  };
}
export function logTail(raw: string) {
  const lines = raw
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .trimEnd()
    .split("\n");
  const clipped = lines.slice(-300).join("\n");
  return (
    (lines.length > 300 || clipped.length > 32000 ? "… 较早日志已省略\n" : "") +
    clipped.slice(-32000)
  );
}
