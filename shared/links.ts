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
      url.search ||
      url.hash
    )
      return null;
    const prefix = repo.pathname.replace(/\/+$/, "") + "/";
    if (!url.pathname.startsWith(prefix)) return null;
    const m = /^(issues|pulls)\/([1-9]\d*)(\/files)?\/?$/.exec(
      url.pathname.slice(prefix.length),
    );
    if (!m || (m[3] && m[1] !== "pulls")) return null;
    const n = Number(m[2]);
    if (!Number.isSafeInteger(n)) return null;
    return {
      n,
      kind: m[1] === "pulls" ? ("pull" as const) : ("issue" as const),
      view: m[3] ? ("files" as const) : ("discussion" as const),
    };
  } catch {
    return null;
  }
}
