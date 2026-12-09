type Thread = {
  id?: number | string;
  updated_at?: string;
  unread?: boolean;
  subject?: { url?: string; html_url?: string } | null;
};

// Both services use one number sequence for issues and pull requests.
export function unreadThreads(threads: Thread[]) {
  const result = [];
  for (const thread of threads) {
    const id = String(thread.id ?? "");
    if (!thread.unread || !/^[1-9]\d*$/.test(id)) continue;
    for (const url of [thread.subject?.url, thread.subject?.html_url]) {
      const match = url?.match(/\/(?:issues|pulls?)\/(\d+)\/?$/);
      const n = Number(match?.[1]);
      if (Number.isSafeInteger(n) && n > 0) {
        result.push({ n, id, updated: thread.updated_at || "" });
        break;
      }
    }
  }
  return result;
}
