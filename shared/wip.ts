// Forgejo's default markers, plus the full-width colon used in Chinese titles.
export function withoutWipPrefix(title: string): string | null {
  const match = /^(?:WIP[:：]|\[WIP\])\s*/i.exec(title);
  return match ? title.slice(match[0].length) : null;
}
