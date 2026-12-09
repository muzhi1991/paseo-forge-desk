type Thread = {
  unread?: boolean;
  subject?: { url?: string; html_url?: string } | null;
};

// Both services use one number sequence for issues and pull requests.
export function unreadNumbers(threads: Thread[]): number[] {
  const numbers = new Set<number>();
  for (const thread of threads) {
    if (!thread.unread) continue;
    for (const url of [thread.subject?.url, thread.subject?.html_url]) {
      const match = url?.match(/\/(?:issues|pulls?)\/(\d+)\/?$/);
      const n = Number(match?.[1]);
      if (Number.isSafeInteger(n) && n > 0) {
        numbers.add(n);
        break;
      }
    }
  }
  return [...numbers];
}
