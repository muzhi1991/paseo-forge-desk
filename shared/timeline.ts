import type { Event } from "./contracts.ts";
export const timelinePageSize = 20;

export function groupActivity(rows: Event[]) {
  const groups: Event[][] = [];
  for (const row of rows) {
    const group = groups.at(-1),
      previous = group?.[0];
    const same =
      previous &&
      row.author === previous.author &&
      row.type === previous.type &&
      row.type !== "pull_push" &&
      !row.reviewId &&
      !previous.reviewId &&
      row.body === previous.body &&
      !!row.commentId === !!previous.commentId;
    if (group && same) group.push(row);
    else groups.push([row]);
  }
  return groups;
}
