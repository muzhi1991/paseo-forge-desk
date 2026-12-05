import { useTimelineSide } from "./useTimelineSide";
import { groupActivity, timelinePageSize } from "../shared/timeline";
import { ForgeLinks, ForgeMarkdown } from "./markdown";
import { ActionMenu } from "./menu";
import { Action, uncertainWrite } from "./ui";
import React, {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { View, Text } from "react-native";
import { Icon, copyText, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useRpc } from "@getpaseo/plugin/client";
import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as api from "../shared/contracts";
import { Button, Field, Row, Txt, useColors, cacheKey, readCache } from "./ui";
import { Editor } from "./editor";
import type { Attachment } from "./attachment";
type Who = { login: string; write: boolean; archived: boolean; url: string };
const labels: Record<string, [string, string]> = {
  close: ["CircleCheck", "关闭了此条目"],
  reopen: ["RotateCcw", "重新打开了此条目"],
  label: ["Tag", "更新了标签"],
  milestone: ["Milestone", "更新了里程碑"],
  assignees: ["User", "更新了负责人"],
  issue_ref: ["Bookmark", "引用了此条目"],
  pull_ref: ["Bookmark", "引用了此条目"],
  comment_ref: ["Bookmark", "引用了此评论"],
  commit_ref: ["GitCommit", "从提交引用了此条目"],
  review: ["GitPullRequest", "提交了审查"],
  pull_push: ["GitCommit", "推送了提交"],
  review_request: ["User", "请求审查"],
  merge_pull: ["GitMerge", "合并了 PR"],
};
export type TimelineNavigation = {
  viewport: (y: number, height: number, direction?: number) => void;
  loadToEnd: (stillCurrent: () => boolean) => Promise<void>;
};
export function Discussion({
  anchor,
  scrollToComment,
  viewportInfo,
  adjustScroll,
  showTimeline,
  navigationRef,
  onReplyFocus,
  onReplyBlur,
  target,
  item,
  who,
  draft,
  save,
  onOpen,
}: {
  target: api.Target;
  item: api.Item;
  anchor: { id: number; focused: boolean } | null;
  showTimeline: (id?: number) => void;
  scrollToComment: (y: number) => void;
  viewportInfo: () => { y: number; height: number };
  adjustScroll: (delta: number) => void;
  navigationRef: React.Ref<TimelineNavigation>;
  onReplyFocus: () => void;
  onReplyBlur: () => void;
  who: Who;
  draft: string;
  save: (v: string) => void;
  onOpen: (n: number, k: api.Item["kind"]) => void;
}) {
  const c = useColors(),
    toast = useToast(),
    open = React.useContext(ForgeLinks).follow,
    query = useQueryClient(),
    read = useRpc(api.timeline),
    readComment = useRpc(api.comment),
    write = useRpc(api.mutate);
  const [menu, setMenu] = useState<api.Event | null>(null),
    [edit, setEdit] = useState<api.Event | null>(null),
    [editText, setEditText] = useState(""),
    [files, setFiles] = useState<Attachment[]>([]),
    [editFiles, setEditFiles] = useState<Attachment[]>([]),
    [focusRequest, setFocusRequest] = useState<{ value: string }>();
  const [pending, confirm] = useState<"delete" | "state" | "reference" | null>(
      null,
    ),
    [title, setTitle] = useState(""),
    [busy, setBusy] = useState(false),
    lock = useRef(false);
  const [receipt, setReceipt] = useState<{
    id: number;
    remaining: Attachment[];
    uploaded?: number[];
    next?: "open" | "closed";
  } | null>(null);
  const focusedId = anchor?.focused ? anchor.id : undefined;
  const [entered, setEntered] = useState(false);
  const [sides, setSides] = useState<{
    id: number;
    before: boolean;
    after: boolean;
  }>({ id: 0, before: false, after: false });
  const beforeActive = !!focusedId && sides.id === focusedId && sides.before;
  const afterActive = !!focusedId && sides.id === focusedId && sides.after;
  const before = useTimelineSide(target, item.n, focusedId, -1, beforeActive);
  const after = useTimelineSide(target, item.n, focusedId, 1, afterActive);
  const endY = useRef<number | null>(null),
    lastGesture = useRef(0);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [uncertain, setUncertain] = useState(false),
    q = useInfiniteQuery({
      ...readCache,
      queryKey: [...cacheKey(target), "timeline", item.n, timelinePageSize],
      enabled: !anchor?.focused && (entered || !!anchor),
      initialPageParam: 1,
      queryFn: ({ pageParam }) =>
        read({ ...target, n: item.n, page: pageParam }),
      getNextPageParam: (last, all) =>
        last.length && last.at(-1)?.id !== all.at(-2)?.at(-1)?.id
          ? all.length + 1
          : undefined,
    });
  useImperativeHandle(navigationRef, () => ({
    viewport: requestEdge,
    async loadToEnd(stillCurrent) {
      let result = q;
      if (!result.data)
        result = await q.fetchNextPage({ cancelRefetch: false });
      while (stillCurrent() && result.hasNextPage && !result.error) {
        const last = result.data?.pages.at(-1)?.at(-1)?.id;
        result = await q.fetchNextPage({ cancelRefetch: false });
        if (
          last &&
          last === result.data?.pages.at(-1)?.at(-1)?.id &&
          result.hasNextPage
        )
          throw Error("时间线分页没有前进，请刷新后重试。");
      }
      if (result.error) throw result.error;
    },
  }));
  const entries = useMemo(
    () =>
      Array.from(
        new Map((q.data?.pages.flat() || []).map((e) => [e.id, e])).values(),
      ),
    [q.data],
  );

  const single = useQuery({
    ...readCache,
    queryKey: [...cacheKey(target), "comment", item.n, focusedId],
    enabled: !!focusedId,
    retry: false,
    initialData: () =>
      focusedId ? entries.find((e) => e.commentId === focusedId) : undefined,
    initialDataUpdatedAt: q.dataUpdatedAt,
    queryFn: () => readComment({ ...target, n: item.n, cid: focusedId! }),
  });
  const visible = useMemo(() => {
    if (!focusedId) return entries;
    const rows = [
      ...(beforeActive
        ? (before.data?.pages
            .slice()
            .reverse()
            .flatMap((p) => p.rows) ?? [])
        : []),
      ...(single.data && !single.error ? [single.data] : []),
      ...(afterActive ? (after.data?.pages.flatMap((p) => p.rows) ?? []) : []),
    ];
    return Array.from(new Map(rows.map((e) => [e.id, e])).values());
  }, [
    focusedId,
    entries,
    beforeActive,
    before.data,
    single.data,
    single.error,
    afterActive,
    after.data,
  ]);
  const groups = useMemo(() => groupActivity(visible), [visible]);
  const firstRow = visible[0]?.id;
  const naturalHeight = useRef(0);
  const [readingSpace, setReadingSpace] = useState(0);
  const prepend = useRef<{ id: string; y: number; cid: number } | null>(null),
    positions = useRef(new Map<string, number>());
  const rootNode = useRef<View>(null),
    nodes = useRef(new Map<string, View>());
  function keepNode(id: string, node: View | null) {
    if (node && focusedId) nodes.current.set(id, node);
    else nodes.current.delete(id);
  }
  // RN Web may report size changes without a layout callback when an
  // unchanged row only moves. Measure that row after a prepend commits.
  useLayoutEffect(() => {
    if (!beforeActive || !before.data || !prepend.current) return;
    const frame = requestAnimationFrame(() => {
      const pending = prepend.current,
        root = rootNode.current;
      if (!pending || !root || pending.cid !== focusedId) return;
      nodes.current.get(pending.id)?.measureLayout(root, (_x, y) => {
        if (prepend.current !== pending) return;
        prepend.current = null;
        adjustScroll(y - pending.y);
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [beforeActive, before.data]);
  function record(e: api.Event, y: number) {
    if (!focusedId) return;
    positions.current.set(e.id, y);
    const pending = prepend.current;
    if (pending?.id === e.id && pending.cid === focusedId && y !== pending.y) {
      prepend.current = null;
      adjustScroll(y - pending.y);
    }
  }
  function requestEdge(y: number, height: number, direction = 0) {
    const start = rootY.current;
    if (start === null || height <= 0) return;
    if (!focusedId && y + height >= start && !entered) setEntered(true);
    if (!direction || Date.now() - lastGesture.current < 350) return;
    if (
      direction < 0 &&
      focusedId &&
      single.data &&
      y <= start + 150 &&
      !(
        beforeActive &&
        (!before.hasNextPage || before.isFetching || before.error)
      )
    ) {
      lastGesture.current = Date.now();
      setReadingSpace((space) =>
        Math.max(space, height - start - naturalHeight.current + 4),
      );
      if (firstRow && positions.current.has(firstRow))
        prepend.current = {
          cid: focusedId,
          id: firstRow,
          y: positions.current.get(firstRow)!,
        };
      if (beforeActive) void before.fetchNextPage({ cancelRefetch: false });
      else
        setSides((v) => ({
          id: focusedId,
          before: true,
          after: v.id === focusedId && v.after,
        }));
    } else if (
      direction > 0 &&
      endY.current !== null &&
      y + height >= start + endY.current - 140
    ) {
      if (
        focusedId &&
        single.data &&
        !(
          afterActive &&
          (!after.hasNextPage || after.isFetching || after.error)
        )
      ) {
        lastGesture.current = Date.now();
        if (afterActive) void after.fetchNextPage({ cancelRefetch: false });
        else
          setSides((v) => ({
            id: focusedId,
            before: v.id === focusedId && v.before,
            after: true,
          }));
      } else if (!focusedId && q.hasNextPage && !q.isFetching && !q.error) {
        lastGesture.current = Date.now();
        void q.fetchNextPage({ cancelRefetch: false });
      }
    }
  }
  const rootY = useRef<number | null>(null),
    rowY = useMemo(() => new Map<number, number>(), [!!focusedId]);
  const handled = useRef<typeof anchor>(null);
  const [highlight, setHighlight] = useState<typeof anchor>(null);
  function locate() {
    if (!anchor || handled.current === anchor || rootY.current === null) return;
    const y = rowY.get(anchor.id);
    if (y === undefined) return;
    handled.current = anchor;
    scrollToComment(rootY.current + y);
    setHighlight(anchor);
  }
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), 2200);
    return () => clearTimeout(timer);
  }, [highlight]);
  useEffect(() => {
    if (!anchor || handled.current === anchor) return;
    if (visible.some((e) => e.commentId === anchor.id)) {
      locate();
      return;
    }
    if (focusedId || !q.data || q.isFetching || q.error) return;
    const pages = q.data.pages,
      tail = pages.at(-1)?.at(-1)?.id;
    if (!q.hasNextPage || (tail && tail === pages.at(-2)?.at(-1)?.id)) {
      handled.current = anchor;
      toast.error("未在此讨论中找到指定评论。");
      return;
    }
    void q.fetchNextPage({ cancelRefetch: false });
  }, [
    anchor,
    visible,
    focusedId,
    q.data,
    q.isFetching,
    q.hasNextPage,
    q.error,
  ]);
  const canWrite = !who.archived && (!item.locked || who.write),
    canState =
      canWrite &&
      item.state !== "merged" &&
      (who.write || who.login === item.author);
  const cmd = (command: api.Command) =>
    write({ ...target, n: item.n, kind: item.kind, command });
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(String(e));
      if (uncertainWrite(e)) setUncertain(true);
    } finally {
      lock.current = false;
      setBusy(false);
      void query.invalidateQueries({ queryKey: cacheKey(target) });
    }
  }
  function quote(e: Pick<api.Event, "author" | "url" | "commentId" | "body">) {
    return (
      "@" +
      e.author +
      " wrote in " +
      (e.url || item.url + "#issuecomment-" + e.commentId) +
      ":\n\n" +
      e.body
        .split("\n")
        .map((l) => "> " + l)
        .join("\n") +
      "\n\n"
    );
  }
  function replyTo(e: Parameters<typeof quote>[0]) {
    const next = (draft ? draft + "\n\n" : "") + quote(e);
    save(next);
    setFocusRequest({ value: next });
  }
  async function finish(r: NonNullable<typeof receipt>) {
    let rest = [...r.remaining];
    const uploaded = [...(r.uploaded || [])];
    setReceipt({ ...r, remaining: rest, uploaded: [...uploaded] });
    while (rest.length) {
      const f = rest[0];
      const uploadedFile = await cmd({
        op: "attach",
        cid: r.id,
        file: f.name,
        base64: f.base64,
      });
      if (uploadedFile.id) uploaded.push(uploadedFile.id);
      rest = rest.slice(1);
      setReceipt({ ...r, remaining: rest, uploaded: [...uploaded] });
    }
    if (uploaded.length) {
      await cmd({ op: "link-assets", cid: r.id, ids: uploaded });
      setReceipt({ ...r, remaining: [], uploaded: [] });
    }
    if (r.next) await cmd({ op: "state", state: r.next });
    setReceipt(null);
  }
  function submit(change = false) {
    void run(async () => {
      const next = change
        ? item.state === "open"
          ? "closed"
          : "open"
        : undefined;
      if (!draft.trim() && !files.length) {
        if (next) await cmd({ op: "state", state: next });
        return;
      }
      const res = await cmd({
        op: "comment",
        body: draft.trim() || files.map((f) => f.name).join("\n"),
      });
      save("");
      setFiles([]);
      await finish({ id: res.id!, remaining: files, next });
      if (focusedId) showTimeline();
    });
  }
  async function copied(s: string) {
    try {
      await copyText(s);
      toast.show("已复制");
    } catch (e) {
      toast.error(String(e));
    }
    setMenu(null);
  }
  function renderEntry(e: api.Event) {
    if (!e.commentId) {
      const [icon, action] = labels[e.type] || ["Activity", e.type];
      return (
        <View
          key={e.id}
          ref={(v) => keepNode(e.id, v)}
          collapsable={false}
          onLayout={(ev) => record(e, ev.nativeEvent.layout.y)}
          style={{
            borderLeftWidth: 2,
            borderColor: c.border,
            marginLeft: 16,
            paddingLeft: 10,
            gap: 4,
          }}
        >
          <Row>
            <View
              style={{
                borderRadius: 16,
                width: 30,
                height: 30,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: c.surface2,
                marginLeft: -25,
              }}
            >
              <Icon name={icon} size={16} color={c.foreground} />
            </View>
            <Txt bold>{e.author}</Txt>
            <Txt muted>
              {action} · {new Date(e.at).toLocaleString()}
            </Txt>
          </Row>
          {e.type === "commit_ref" && e.targetUrl ? (
            <Text
              accessibilityRole="link"
              accessibilityLabel={"查看提交 " + e.target}
              onPress={() => open(e.targetUrl)}
              style={{
                color: c.accent,
                fontSize: 14,
                lineHeight: 21,
                paddingVertical: 4,
              }}
            >
              {e.target} ↗
            </Text>
          ) : e.targetUrl ? (
            <Button
              label={e.target || "查看引用来源"}
              onPress={() => void open(e.targetUrl)}
            />
          ) : (
            !!e.target && <Txt>{e.target}</Txt>
          )}
          {e.type === "review" && e.body ? (
            <ForgeMarkdown>{e.body}</ForgeMarkdown>
          ) : null}
          {e.reviewId > 0 && (
            <ReviewNotes
              target={target}
              n={item.n}
              reviewId={e.reviewId}
              reply={
                canWrite
                  ? (r) => {
                      replyTo({ ...r, commentId: 0 });
                    }
                  : undefined
              }
            />
          )}
        </View>
      );
    }
    const own = edit?.id === e.id;
    return (
      <View
        key={(focusedId ? "focused:" : "") + e.id}
        ref={(v) => keepNode(e.id, v)}
        collapsable={false}
        onLayout={(ev) => {
          record(e, ev.nativeEvent.layout.y);
          rowY.set(e.commentId, ev.nativeEvent.layout.y);
          if (e.commentId === anchor?.id) locate();
        }}
        style={{
          borderWidth: 1,
          borderColor: highlight?.id === e.commentId ? c.accent : c.border,
          borderRadius: 5,
        }}
      >
        <View
          style={{
            padding: 7,
            backgroundColor: c.surface1,
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <View style={{ flexShrink: 1 }}>
            <Txt bold>{e.author}</Txt>
            <Txt muted>{new Date(e.at).toLocaleString()}</Txt>
          </View>
          <ActionMenu
            label="评论操作"
            icon="Ellipsis"
            options={() => ({
              entries: [
                ...(canWrite
                  ? [
                      {
                        label: "引用回复",
                        icon: "Quote",
                        run: () => {
                          replyTo(e);
                        },
                      },
                    ]
                  : []),
                {
                  label: "复制链接",
                  icon: "Link",
                  run: () =>
                    void copied(
                      e.url || item.url + "#issuecomment-" + e.commentId,
                    ),
                },
                {
                  label: "复制 Markdown",
                  icon: "Copy",
                  run: () => void copied(e.body),
                },
                ...(canWrite
                  ? [
                      {
                        label: "在新 Issue 中引用",
                        icon: "CircleDot",
                        run: () => {
                          setMenu(e);
                          setTitle("");
                          confirm("reference");
                        },
                      },
                    ]
                  : []),
                ...(canWrite && (who.write || who.login === e.author)
                  ? [
                      {
                        label: "编辑",
                        icon: "Pencil",
                        run: () => {
                          setEdit(e);
                          setEditText(e.body);
                          setEditFiles([]);
                        },
                      },
                      {
                        label: "删除",
                        icon: "Trash2",
                        danger: true,
                        run: () => {
                          setMenu(e);
                          confirm("delete");
                        },
                      },
                    ]
                  : []),
              ],
              reactions: canWrite
                ? (["+1", "heart", "hooray"] as const).map((emoji, i) => ({
                    label: ["👍", "❤️", "🎉"][i],
                    run: () =>
                      void run(async () => {
                        await cmd({
                          op: "react",
                          cid: e.commentId,
                          emoji,
                          remove: false,
                        });
                      }),
                  }))
                : undefined,
            })}
          />
        </View>
        <View style={{ padding: 10 }}>
          {own ? (
            <Editor
              target={target}
              value={editText}
              set={setEditText}
              files={editFiles}
              setFiles={setEditFiles}
              editing
              busy={busy}
              onCancel={() => setEdit(null)}
              onSend={() =>
                void run(async () => {
                  await cmd({
                    op: "edit",
                    cid: e.commentId,
                    updated: e.updated,
                    body: editText,
                  });
                  setEdit(null);
                  setEditFiles([]);
                  await finish({
                    id: e.commentId,
                    remaining: editFiles,
                  });
                })
              }
            />
          ) : (
            <>
              <CommentBody
                body={e.body}
                expanded={expanded.has(e.id)}
                toggle={() =>
                  setExpanded((prev) => {
                    const next = new Set(prev);
                    if (next.has(e.id)) next.delete(e.id);
                    else next.add(e.id);
                    return next;
                  })
                }
              />
              {e.attachments?.length !== 0 && (
                <Assets
                  target={target}
                  cid={e.commentId}
                  attachments={e.attachments}
                  open={open}
                />
              )}
            </>
          )}
        </View>
      </View>
    );
  }
  return (
    <View
      ref={rootNode}
      collapsable={false}
      onLayout={(e) => {
        rootY.current = e.nativeEvent.layout.y;
        naturalHeight.current = e.nativeEvent.layout.height - readingSpace;
        const { y, height } = viewportInfo();
        requestEdge(y, height);
        locate();
      }}
      style={{ gap: 10 }}
    >
      {q.isLoading && <Txt muted>读取时间线…</Txt>}
      {!focusedId && q.error && <Txt>{String(q.error)}</Txt>}
      {focusedId && (
        <>
          {single.isLoading && <Txt muted>正在读取引用的评论…</Txt>}
          {single.error && (
            <>
              <Txt>{String(single.error)}</Txt>
              <Button
                label="在时间线中查找"
                onPress={() => showTimeline(focusedId)}
              />
              <Button
                label="重试读取评论"
                onPress={() => void single.refetch()}
              />
            </>
          )}
        </>
      )}
      {beforeActive && before.error && (
        <Button
          label="重试加载较早活动"
          onPress={() =>
            void (before.isFetchNextPageError
              ? before.fetchNextPage()
              : before.refetch())
          }
        />
      )}
      {beforeActive && before.data && !before.hasNextPage && (
        <ForgeMarkdown>{item.body}</ForgeMarkdown>
      )}
      {groups.flatMap((group) => {
        const first = group[0],
          fold = group.length >= 3,
          openGroup = group.some((e) => expanded.has("group:" + e.id));
        const toggleGroup = () =>
          setExpanded((prev) => {
            const next = new Set(prev);
            for (const e of group) {
              if (openGroup) next.delete("group:" + e.id);
              else next.add("group:" + e.id);
            }
            return next;
          });
        const summary = fold ? (
          <View
            key={"group:" + first.id}
            ref={(v) => keepNode(first.id, v)}
            collapsable={false}
            onLayout={(ev) => {
              if (openGroup) return;
              const y = ev.nativeEvent.layout.y;
              for (const e of group) {
                record(e, y);
                if (e.commentId) rowY.set(e.commentId, y);
              }
              if (anchor && group.some((e) => e.commentId === anchor.id))
                locate();
            }}
          >
            <Action
              icon={openGroup ? "ChevronDown" : "ChevronRight"}
              label={
                (openGroup ? "收起" : "展开") +
                " " +
                group.length +
                (first.commentId ? " 条重复评论" : " 条时间线活动") +
                " · " +
                first.author
              }
              onPress={toggleGroup}
            />
          </View>
        ) : null;
        if (fold && !openGroup) return [summary];
        return [summary, ...group.map(renderEntry)];
      })}
      <View
        onLayout={(ev) => {
          endY.current = ev.nativeEvent.layout.y;
        }}
        style={{ height: 1 }}
      />
      {anchor && handled.current !== anchor && q.isFetching && (
        <Txt muted>正在定位评论…</Txt>
      )}
      {afterActive && after.error && (
        <Button
          label="重试加载较晚活动"
          onPress={() =>
            void (after.isFetchNextPageError
              ? after.fetchNextPage()
              : after.refetch())
          }
        />
      )}
      {!focusedId && q.error && (
        <Button
          label="重试加载活动"
          onPress={() =>
            void (q.isFetchNextPageError ? q.fetchNextPage() : q.refetch())
          }
        />
      )}
      {(before.isFetching || after.isFetching || q.isFetchingNextPage) && (
        <Txt muted>加载活动中…</Txt>
      )}
      {uncertain && (
        <>
          <Txt>请求结果待核对。请刷新时间线确认远端状态，再决定是否重试。</Txt>
          <Button label="已核对远端结果" onPress={() => setUncertain(false)} />
        </>
      )}
      {receipt && (
        <>
          <Txt>
            评论已保存，剩余附件 {receipt.remaining.length} 个
            {receipt.next ? "，待更新状态" : ""}。
          </Txt>
          <Button
            label="继续未完成操作"
            disabled={busy || uncertain}
            onPress={() => void run(() => finish(receipt))}
          />
        </>
      )}
      {canWrite && !receipt && (
        <Editor
          target={target}
          value={draft}
          set={save}
          files={files}
          setFiles={setFiles}
          busy={busy || uncertain}
          focusRequest={focusRequest}
          onFocus={onReplyFocus}
          onBlur={onReplyBlur}
          onSend={() => submit()}
          onState={canState ? () => confirm("state") : undefined}
          stateLabel={
            (item.state === "open" ? "关闭" : "重开") +
            (item.kind === "pull" ? " PR" : "议题")
          }
        />
      )}
      {focusedId && readingSpace > 0 && (
        <View style={{ height: readingSpace }} />
      )}
      <Modal
        title={
          pending === "delete"
            ? "删除此评论？"
            : pending === "reference"
              ? "在新 Issue 中引用"
              : "更新条目状态？"
        }
        open={!!pending}
        onOpenChange={(v) => {
          if (!v) {
            confirm(null);
            setMenu(null);
          }
        }}
      >
        <Modal.Content>
          <Txt>
            {target.repo} #{item.n} · {item.title}
          </Txt>
          {pending === "reference" && (
            <Field
              value={title}
              onChangeText={setTitle}
              placeholder="新 Issue 标题"
            />
          )}
          <Button
            label="确认"
            disabled={busy || (pending === "reference" && !title.trim())}
            onPress={() => {
              const op = pending,
                e = menu;
              confirm(null);
              setMenu(null);
              if (op === "state") submit(true);
              else if (e)
                void run(async () => {
                  if (op === "delete") {
                    await cmd({
                      op: "delete",
                      cid: e.commentId,
                      updated: e.updated,
                    });
                    if (focusedId) showTimeline();
                  } else {
                    const r = await cmd({
                      op: "create",
                      title,
                      body: quote(e),
                    });
                    onOpen(r.id!, "issue");
                  }
                });
            }}
          />
        </Modal.Content>
      </Modal>
    </View>
  );
}

function CommentBody({
  body,
  expanded,
  toggle,
}: {
  body: string;
  expanded: boolean;
  toggle: () => void;
}) {
  const preview = useMemo(() => {
    const cut = body.slice(0, 1000).split("\n").slice(0, 10).join("\n");
    return body.length > 1600 || body.split("\n", 21).length > 20 ? cut : null;
  }, [body]);
  return (
    <>
      {preview !== null && !expanded ? (
        <ForgeMarkdown>{preview + "…"}</ForgeMarkdown>
      ) : (
        <ForgeMarkdown>{body}</ForgeMarkdown>
      )}
      {preview !== null && (
        <Action
          icon={expanded ? "ChevronUp" : "ChevronDown"}
          label={expanded ? "收起评论" : "展开完整评论"}
          onPress={toggle}
        />
      )}
    </>
  );
}
function Assets({
  target,
  cid,
  attachments,
  open,
}: {
  target: api.Target;
  cid: number;
  attachments?: api.CommentAttachment[];
  open: (url: string) => void;
}) {
  const read = useRpc(api.assets),
    [show, setShow] = useState(false);
  const q = useQuery({
    ...readCache,
    queryKey: [...cacheKey(target), "assets", cid],
    queryFn: () => read({ ...target, cid }),
    enabled: attachments === undefined,
    staleTime: 60000,
  });
  const files = attachments ?? q.data;
  if (!files?.length) return null;
  return (
    <View>
      <Button
        label={show ? "收起附件" : "查看附件"}
        onPress={() => setShow(!show)}
      />
      {show && (
        <>
          {files.map((a) => (
            <Button key={a.id} label={a.name} onPress={() => open(a.url)} />
          ))}
        </>
      )}
    </View>
  );
}
function ReviewNotes({
  target,
  n,
  reviewId,
  reply,
}: {
  target: api.Target;
  n: number;
  reviewId: number;
  reply?: (r: { author: string; body: string; url: string }) => void;
}) {
  const read = useRpc(api.reviewNotes),
    q = useInfiniteQuery({
      ...readCache,
      queryKey: [...cacheKey(target), "reviewNotes", n, reviewId],
      initialPageParam: 1,
      queryFn: ({ pageParam }) =>
        read({ ...target, n, reviewId, page: pageParam }),
      getNextPageParam: (last, all) =>
        last.length > 0 ? all.length + 1 : undefined,
    });
  return (
    <View>
      {q.error && <Txt>{String(q.error)}</Txt>}
      {q.data?.pages.flat().map((r) => (
        <View key={r.id}>
          <Txt bold>
            {r.path} · {r.line}
          </Txt>
          <Txt muted>{r.author}</Txt>
          <ForgeMarkdown>{r.body}</ForgeMarkdown>
          {reply && <Button label="引用到讨论" onPress={() => reply(r)} />}
        </View>
      ))}
      {q.hasNextPage && (
        <Button label="更多行评" onPress={() => void q.fetchNextPage()} />
      )}
    </View>
  );
}
