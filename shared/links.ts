// Preserve deep links that need a browser-only view, anchor or filter.
export function itemLink(
  raw: string,
  repository: string,
  pageUrl = repository + "/",
) {
  try {
    const repo = new URL(repository),
      url = new URL(raw, pageUrl);
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.origin !== repo.origin ||
      url.search
    )
      return null;
    const prefix = repo.pathname.replace(/\/+$/, "") + "/";
    if (!url.pathname.startsWith(prefix)) return null;
    const m = /^(issues|pulls?)\/([1-9]\d*)(\/(?:files|commits))?\/?$/.exec(
      url.pathname.slice(prefix.length),
    );
    if (!m || (m[3] && m[1] === "issues")) return null;
    const n = Number(m[2]);
    if (!Number.isSafeInteger(n)) return null;
    const comment = /^#issuecomment-([1-9]\d*)$/.exec(url.hash);
    if (
      url.hash &&
      (!comment || m[3] || !Number.isSafeInteger(Number(comment[1])))
    )
      return null;
    return {
      ...(comment ? { commentId: Number(comment[1]) } : {}),
      n,
      kind: m[1] !== "issues" ? ("pull" as const) : ("issue" as const),
      view:
        m[3] === "/commits"
          ? ("commits" as const)
          : m[3]
            ? ("files" as const)
            : ("discussion" as const),
    };
  } catch {
    return null;
  }
}

export function commitLink(
  raw: string,
  repository: string,
  pageUrl = repository + "/",
) {
  try {
    const repo = new URL(repository),
      url = new URL(raw, pageUrl);
    if (
      !/^https?:$/.test(url.protocol) ||
      url.origin !== repo.origin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    const prefix = repo.pathname.replace(/\/+$/, "") + "/";
    if (!url.pathname.startsWith(prefix)) return null;
    const match =
      /^(?:commit|pulls?\/([1-9]\d*)\/commits)\/([a-f0-9]{40}|[a-f0-9]{64})\/?$/i.exec(
        url.pathname.slice(prefix.length),
      );
    if (!match) return null;
    const pull = match[1] ? Number(match[1]) : null;
    if (pull !== null && !Number.isSafeInteger(pull)) return null;
    return { sha: match[2].toLowerCase(), pull };
  } catch {
    return null;
  }
}
