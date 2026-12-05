import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useRpc } from "@getpaseo/plugin/client";
import * as api from "../shared/contracts";
import { cacheKey, readCache } from "./ui";

export function useTimelineSide(
  target: api.Target,
  n: number,
  cid: number | undefined,
  step: -1 | 1,
  active: boolean,
) {
  const qc = useQueryClient(),
    seek = useRpc(api.timelineAnchor),
    read = useRpc(api.timeline);
  const key = [...cacheKey(target), "timeline-anchor", n, cid];
  return useInfiniteQuery({
    ...readCache,
    queryKey: [...key, step],
    enabled: !!cid && active,
    retry: false,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      if (pageParam) {
        const rows = await read({ ...target, n, page: pageParam });
        return { rows, next: rows.length ? pageParam + step : 0 };
      }
      const pivot = await qc.fetchQuery({
        ...readCache,
        queryKey: key,
        queryFn: () => seek({ ...target, n, cid: cid! }),
      });
      const index = pivot.rows.findIndex((e) => e.commentId === cid);
      if (index < 0) throw Error("评论位置已变化，请刷新后重试。");
      let rows =
        step < 0 ? pivot.rows.slice(0, index) : pivot.rows.slice(index + 1);
      let next = pivot.page + step;
      if (!rows.length && next > 0) {
        rows = await read({ ...target, n, page: next });
        next = rows.length ? next + step : 0;
      }
      return { rows, next };
    },
    getNextPageParam: (last, all) => {
      const tail = last.rows.at(-1)?.id;
      return last.next > 0 && !(tail && tail === all.at(-2)?.rows.at(-1)?.id)
        ? last.next
        : undefined;
    },
  });
}
