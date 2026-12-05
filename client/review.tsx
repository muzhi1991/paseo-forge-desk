import { useReadingWindow, type ReadingNavigation } from "./useReadingWindow";
import { ForgeMarkdown } from "./markdown";
import React, {
  useEffect,
  useImperativeHandle,
  useRef,
  useMemo,
  useState,
} from "react";
import { View, Text, Pressable, Platform, StyleSheet } from "react-native";
import { Icon, ScrollView, Modal } from "@getpaseo/plugin/client/ui";
import { useRpc } from "@getpaseo/plugin/client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import * as api from "../shared/contracts";
import { patchRows, type Gap } from "../shared/patch";
import {
  Action,
  Palette,
  Button,
  Field,
  Row,
  Txt,
  useColors,
  cacheKey,
  readCache,
} from "./ui";
export type ReviewDraft = {
  head: string;
  notes: api.Note[];
  summary: string;
  verdict: "COMMENT" | "APPROVED" | "REQUEST_CHANGES";
};
type FileInfo = {
  page?: number;
  path: string;
  previous: string;
  added: number;
  deleted: number;
};
type FileProps = {
  commit?: string;
  target: api.Target;
  item: api.Item;
  file: FileInfo;
};
type PatchDisplay = { limit: number; openGaps: Set<number> };
function ContextGap({
  commit,
  gap,
  target,
  item,
  file,
  display,
}: { gap: Gap; display: PatchDisplay } & FileProps) {
  const c = useColors(),
    read = useRpc(api.contextLines),
    [open, setOpen] = useState(() => display.openGaps.has(gap.line));
  const q = useInfiniteQuery({
    ...readCache,
    queryKey: [
      ...cacheKey(target),
      "context",
      item.n,
      commit ? "commit" : "pull",
      commit ?? item.head,
      file.path,
      gap.line,
      gap.length,
    ],
    enabled: open,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const count = Math.min(40, (gap.length ?? Infinity) - pageParam);
      if (gap.local)
        return {
          lines: gap.local.slice(pageParam, pageParam + count),
          more: pageParam + count < gap.local.length,
        };
      return read({
        ...target,
        n: item.n,
        path: file.path,
        head: commit ?? item.head,
        commit,
        start: gap.line + pageParam,
        count,
      });
    },
    getNextPageParam: (last, pages) => {
      const seen = pages.reduce((a, p) => a + p.lines.length, 0);
      return last.more && last.lines.length && seen < (gap.length ?? Infinity)
        ? seen
        : undefined;
    },
  });
  return (
    <View style={{ backgroundColor: c.surface1 }}>
      <Action
        icon={open ? "ChevronUp" : "ChevronsUpDown"}
        label={
          open
            ? "收起未修改行"
            : gap.length
              ? "展开 " + gap.length + " 行未修改内容"
              : "查看后续未修改行"
        }
        onPress={() => {
          if (open) display.openGaps.delete(gap.line);
          else display.openGaps.add(gap.line);
          setOpen(!open);
        }}
      />
      {open && (
        <>
          {q.isLoading && <Txt muted>读取上下文…</Txt>}
          {q.error && (
            <>
              <Txt>{String(q.error)}</Txt>
              <Action
                label="重试"
                onPress={() =>
                  void (q.isFetchNextPageError
                    ? q.fetchNextPage()
                    : q.refetch())
                }
              />
            </>
          )}
          {q.data?.pages
            .flatMap((p) => p.lines)
            .map((text, i) => (
              <View
                key={i}
                style={{ flexDirection: "row", paddingHorizontal: 4 }}
              >
                <Text
                  style={{
                    color: c.foregroundMuted,
                    fontSize: 11,
                    lineHeight: 21,
                    width: 68,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {gap.old + i} {gap.line + i}
                </Text>
                <Text
                  selectable
                  style={{
                    flexShrink: 1,
                    color: c.foreground,
                    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
                    fontSize: 13,
                    lineHeight: 21,
                  }}
                >
                  {text || " "}
                </Text>
              </View>
            ))}
          {q.data?.pages[0].lines.length === 0 && <Txt muted>已到文件末尾</Txt>}
          {q.hasNextPage && (
            <Action
              label="继续展开未修改行"
              disabled={q.isFetching}
              onPress={() => void q.fetchNextPage()}
            />
          )}
        </>
      )}
    </View>
  );
}
function Patch({
  patch,
  comment,
  wrap,
  scope,
  display,
  complete,
}: {
  scope: FileProps;
  display: PatchDisplay;
  complete: boolean;
  patch: string;
  wrap: boolean;
  comment?: (old: number, line: number) => void;
}) {
  const c = useColors(),
    lines = useMemo(() => patchRows(patch, complete), [patch, complete]),
    [count, show] = useState(display.limit);
  const mono = {
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
    fontSize: 13,
    lineHeight: 21,
  };
  const gutterWidth =
    Math.max(3, ...lines.map((l) => String(Math.max(l.old, l.line)).length)) *
      8 +
    5;
  const body = (
    <View style={{ minWidth: "100%" }}>
      {lines.slice(0, count).map((v, i) => {
        if (v.gap)
          return (
            <ContextGap key={i} gap={v.gap} display={display} {...scope} />
          );
        const hunk = v.text.startsWith("@@ "),
          change =
            v.line && v.text[0] === "+"
              ? "+"
              : v.old && v.text[0] === "-"
                ? "−"
                : "";
        const ink =
          change === "+"
            ? c.statusSuccess
            : change === "−"
              ? c.statusDanger
              : c.foregroundMuted;
        if (hunk)
          return (
            <View
              key={i}
              style={{
                backgroundColor: c.surface2,
                paddingHorizontal: 8,
                paddingVertical: 3,
              }}
            >
              <Text
                selectable
                style={{ ...mono, fontSize: 11, color: c.foregroundMuted }}
              >
                {v.text}
              </Text>
            </View>
          );
        const numbers = (
          <>
            {[v.old, v.line].map((n, k) => (
              <Text
                key={k}
                style={{
                  ...mono,
                  width: gutterWidth,
                  textAlign: "right",
                  fontSize: 11,
                  color: c.foregroundMuted,
                }}
              >
                {n || ""}
              </Text>
            ))}
          </>
        );
        return (
          <View
            key={i}
            style={{
              flexDirection: "row",
              alignItems: "flex-start",
              minHeight: 22,
              borderLeftWidth: 2,
              borderColor: change ? ink : "transparent",
            }}
          >
            {!!change && (
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  { backgroundColor: ink, opacity: 0.14 },
                ]}
              />
            )}
            {comment && (v.old || v.line) ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  "评论" + (v.line ? "新行 " + v.line : "旧行 " + v.old)
                }
                onPress={() => comment(v.line ? 0 : v.old, v.line)}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  minHeight: 22,
                  backgroundColor: pressed ? c.surface2 : "transparent",
                })}
              >
                {numbers}
              </Pressable>
            ) : (
              <View style={{ flexDirection: "row" }}>{numbers}</View>
            )}
            <Text
              style={{ ...mono, width: 20, textAlign: "center", color: ink }}
            >
              {change}
            </Text>
            <Text
              selectable
              style={{
                ...mono,
                color: c.foreground,
                ...(wrap ? { flex: 1, minWidth: 0 } : { paddingRight: 10 }),
              }}
            >
              {v.spans
                ? v.spans.map((span, j) => (
                    <Text
                      key={j}
                      style={
                        span.changed
                          ? {
                              backgroundColor: /^#[0-9a-f]{6}$/i.test(ink)
                                ? ink + "66"
                                : ink,
                              fontWeight: "600",
                            }
                          : undefined
                      }
                    >
                      {span.text.replace(/\t/g, "    ")}
                    </Text>
                  ))
                : (v.old || v.line ? v.text.slice(1) : v.text).replace(
                    /\t/g,
                    "    ",
                  ) || " "}
            </Text>
          </View>
        );
      })}
    </View>
  );
  return (
    <>
      {wrap ? (
        body
      ) : (
        <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }}>
          {body}
        </ScrollView>
      )}
      {count < lines.length && (
        <Action
          label={"继续显示差异 · 剩余 " + (lines.length - count) + " 行"}
          onPress={() => {
            display.limit = count + 160;
            show(display.limit);
          }}
        />
      )}
    </>
  );
}
type DiffProps = FileProps & {
  wrap: boolean;
  checkingHead: boolean;
  comment?: (old: number, line: number) => void;
  ready?: () => void;
};
function FileDiff({
  commit,
  target,
  item,
  file,
  wrap,
  checkingHead,
  comment,
  ready,
  display,
  height,
}: DiffProps & { display: PatchDisplay; height: React.RefObject<number> }) {
  const getDiff = useRpc(api.diff);
  const diff = useQuery({
    ...readCache,
    gcTime: 60_000,
    queryKey: [
      ...cacheKey(target),
      item.n,
      commit ? "commit" : "pull",
      commit ?? item.head,
      "diff",
      file.path,
    ],
    enabled: !checkingHead,
    queryFn: () =>
      getDiff({
        ...target,
        n: item.n,
        path: file.path,
        previous: file.previous,
        filePage: file.page,
        head: commit ?? item.head,
        commit,
      }),
  });
  useEffect(() => {
    if (!ready || (!diff.data && !diff.error)) return;
    const frame = requestAnimationFrame(ready);
    return () => cancelAnimationFrame(frame);
  }, [ready, diff.data, diff.error]);
  return (
    <View
      style={
        diff.data || diff.error ? undefined : { minHeight: height.current }
      }
      onLayout={(e) => {
        if (diff.data || diff.error)
          height.current = e.nativeEvent.layout.height;
      }}
    >
      {diff.isLoading && <Txt muted>读取差异…</Txt>}
      {diff.error && (
        <>
          <Txt>{String(diff.error)}</Txt>
          <Action label="重试读取差异" onPress={() => void diff.refetch()} />
        </>
      )}
      {diff.data?.truncated && (
        <Txt muted>差异已截断或无法定位文本行，可在原网页查看。</Txt>
      )}
      {diff.data && (
        <Patch
          patch={diff.data.patch}
          scope={{ target, item, file, commit }}
          display={display}
          complete={!diff.data.truncated}
          wrap={wrap}
          comment={diff.data.truncated ? undefined : comment}
        />
      )}
    </View>
  );
}
function FileBlock({
  near,
  layout,
  ...props
}: DiffProps & { near: boolean; layout: (y: number, height: number) => void }) {
  const c = useColors(),
    { file, ready } = props;
  const [collapsed, setCollapsed] = useState(false);
  const height = useRef(120);
  const [display] = useState<PatchDisplay>(() => ({
    limit: 160,
    openGaps: new Set(),
  }));
  useEffect(() => {
    if (collapsed && ready) ready();
  }, [collapsed, ready]);
  return (
    <View
      onLayout={(e) =>
        layout(e.nativeEvent.layout.y, e.nativeEvent.layout.height)
      }
      style={{
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 6,
        overflow: "hidden",
        minWidth: 0,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={file.path}
        accessibilityState={{ expanded: !collapsed }}
        onPress={() => setCollapsed(!collapsed)}
        style={{
          backgroundColor: c.surface1,
          padding: 8,
          gap: 4,
          borderBottomWidth: 1,
          borderColor: c.border,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon
            name={collapsed ? "ChevronRight" : "ChevronDown"}
            size={16}
            color={c.foregroundMuted}
          />
          <Text
            style={{
              flex: 1,
              fontSize: 14,
              fontWeight: "600",
              color: c.foreground,
            }}
          >
            {file.path}
          </Text>
        </View>
        <Row>
          <Text style={{ color: c.statusSuccess }}>+{file.added}</Text>
          <Text style={{ color: c.statusDanger }}>−{file.deleted}</Text>
          {file.previous && file.previous !== file.path ? (
            <Txt muted size={12}>
              原路径 {file.previous}
            </Txt>
          ) : null}
        </Row>
      </Pressable>
      {!collapsed &&
        (near ? (
          <FileDiff {...props} height={height} display={display} />
        ) : (
          <View style={{ height: height.current }} />
        ))}
    </View>
  );
}
export function Review({
  commit,
  target,
  item,
  draft,
  save,
  busy,
  canWrite,
  self,
  submit,
  fileSelection,
  viewportInfo,
  adjustScroll,
  recover,
  navigationRef,
  setFileSelection,
  checkingHead,
}: {
  commit?: string;
  recover: (
    offset: (key: string) => number | undefined,
    settled: boolean,
  ) => boolean;
  adjustScroll: (delta: number) => void;
  viewportInfo: () => { y: number; height: number };
  navigationRef: React.Ref<ReadingNavigation>;
  checkingHead: boolean;
  fileSelection: { page: number; path: string };
  setFileSelection: (v: { page: number; path: string }) => void;
  target: api.Target;
  item: api.Item;
  draft: ReviewDraft;
  save: (v: ReviewDraft) => void;
  busy: boolean;
  canWrite: boolean;
  self: boolean;
  submit: (c: api.Command, onSuccess: () => void) => void;
}) {
  const c = useColors(),
    getFiles = useRpc(api.files),
    [wrap, setWrap] = useState(true),
    [relocate, setRelocate] = useState(-1),
    [form, formSet] = useState(false),
    [edit, setEdit] = useState<{ note: api.Note; index: number } | null>(null);
  const files = useInfiniteQuery({
    ...readCache,
    queryKey: [
      ...cacheKey(target),
      item.n,
      commit ? "commit" : "pull",
      commit ?? item.head,
      "changed-files",
    ],
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      getFiles({ ...target, n: item.n, page: pageParam, commit }),
    getNextPageParam: (last, pages) =>
      last.length && last.at(-1)?.path !== pages.at(-2)?.at(-1)?.path
        ? pages.length + 1
        : undefined,
  });
  const all = useMemo(
    () =>
      Array.from(
        new Map(files.data?.pages.flat().map((f) => [f.path, f])).values(),
      ),
    [files.data],
  );
  const [count, setCount] = useState(() =>
    Math.max(1, all.findIndex((f) => f.path === fileSelection.path) + 1),
  );
  const shown = all.slice(0, count),
    last = shown.at(-1);
  const rootY = useRef(0),
    loaded = useRef(""),
    pending = useRef(false);
  const listY = useRef<number | null>(null);
  const keys = useMemo(
    () => all.slice(0, count).map((f) => f.path),
    [all, count],
  );
  const reading = useReadingWindow(
    keys,
    8,
    () => 180,
    viewportInfo,
    adjustScroll,
    updateViewport,
  );
  const check = reading.check;
  function updateViewport() {
    recover(reading.offset, !!files.data && !!last);
    const { y, height } = viewportInfo();
    const tail = last && reading.offset(last.path);
    if (
      tail === undefined ||
      !last ||
      pending.current ||
      files.error ||
      files.isFetching
    )
      return;
    const tailEnd = tail + reading.height(last.path);
    if (tailEnd > y + height + 160) return;
    if (loaded.current !== last.path && tailEnd >= y - 320) return;
    if (count < all.length) {
      loaded.current = "";
      setCount(count + 1);
      setFileSelection({
        page: files.data?.pages.length ?? 1,
        path: all[count].path,
      });
    } else if (files.hasNextPage) {
      pending.current = true;
      void files.fetchNextPage({ cancelRefetch: false }).finally(() => {
        pending.current = false;
        check();
      });
    }
  }
  useImperativeHandle(navigationRef, () => ({
    viewport: check,
    mark: reading.mark,
  }));
  useEffect(() => {
    check();
  }, [files.data, files.isFetching]);
  const stale = !!draft.head && draft.head !== item.head,
    reset = () =>
      save({ head: item.head, notes: [], summary: "", verdict: "COMMENT" });
  return (
    <View
      collapsable={false}
      onLayout={(e) => {
        rootY.current = e.nativeEvent.layout.y;
        if (listY.current !== null)
          reading.setOrigin(rootY.current + listY.current);
      }}
      style={{ gap: 8 }}
    >
      <Row>
        <Txt muted size={12}>
          {commit ? "单次提交" : "提交"} {(commit ?? item.head).slice(0, 10)}
        </Txt>
        <Action label="自动换行" active={wrap} onPress={() => setWrap(!wrap)} />
      </Row>
      {canWrite && (
        <Txt muted size={11}>
          旧行 / 新行 · 点差异行号添加行评
        </Txt>
      )}
      <View
        style={{ gap: 8 }}
        onLayout={(e) => {
          listY.current = e.nativeEvent.layout.y;
          reading.setOrigin(rootY.current + listY.current);
        }}
      >
        {shown.map((file, i) => (
          <FileBlock
            commit={commit}
            key={file.path}
            near={i >= reading.range.first && i < reading.range.end}
            layout={(_y, height) => reading.measure(file.path, height)}
            target={target}
            item={item}
            file={file}
            wrap={wrap}
            checkingHead={checkingHead}
            ready={
              i === shown.length - 1
                ? () => {
                    loaded.current = file.path;
                    check();
                  }
                : undefined
            }
            comment={
              canWrite && (!stale || relocate >= 0)
                ? (old, line) =>
                    setEdit({
                      index: relocate,
                      note: {
                        path: file.path,
                        old,
                        line,
                        body: relocate >= 0 ? draft.notes[relocate].body : "",
                        revision: item.head,
                      },
                    })
                : undefined
            }
          />
        ))}
      </View>
      {files.isFetching && <Txt muted>读取文件…</Txt>}
      {files.error && (
        <>
          <Txt>{String(files.error)}</Txt>
          <Action
            label="重试读取文件"
            onPress={() =>
              void (files.isFetchNextPageError
                ? files.fetchNextPage()
                : files.refetch())
            }
          />
        </>
      )}
      {!all.length && files.data && <Txt muted>没有变更文件</Txt>}
      {!commit && (
        <>
          {stale && <Txt>PR 已更新。请核对原草稿并按新差异重新定位。</Txt>}
          {draft.notes.map((n, i) => (
            <View key={i}>
              <Txt muted>
                {n.path} · {n.line ? "新行 " + n.line : "旧行 " + n.old}
              </Txt>
              <ForgeMarkdown>{n.body}</ForgeMarkdown>
              {stale && n.revision !== item.head && (
                <Button
                  label={
                    relocate === i ? "请选择目标文件和行" : "重新定位此行评"
                  }
                  onPress={() => setRelocate(i)}
                />
              )}
              <Row>
                <Button
                  label="编辑"
                  onPress={() => setEdit({ index: i, note: n })}
                />
                <Button
                  label="移除"
                  onPress={() =>
                    save({
                      ...draft,
                      notes: draft.notes.filter((_, j) => i !== j),
                    })
                  }
                />
              </Row>
            </View>
          ))}
          {stale && draft.notes.every((n) => n.revision === item.head) && (
            <Button
              label="使用最新提交"
              onPress={() => save({ ...draft, head: item.head })}
            />
          )}
          <Button
            label={"提交审查 · " + draft.notes.length + " 条行评"}
            disabled={!canWrite || stale || busy}
            onPress={() => formSet(true)}
          />
          <Modal
            title="行评草稿"
            open={!!edit}
            onOpenChange={(v) => {
              if (!v) setEdit(null);
            }}
          >
            <Modal.Content>
              <Palette.Provider value={c}>
                {edit && (
                  <>
                    <Txt>
                      {edit.note.path} · {edit.note.line || edit.note.old}
                    </Txt>
                    <Field
                      multiline
                      value={edit.note.body}
                      onChangeText={(body) =>
                        setEdit({ ...edit, note: { ...edit.note, body } })
                      }
                    />
                    <Button
                      label="保存草稿"
                      disabled={!edit.note.body.trim()}
                      onPress={() => {
                        const notes = draft.notes.slice();
                        if (edit.index < 0) notes.push(edit.note);
                        else notes[edit.index] = edit.note;
                        save({
                          ...draft,
                          head: notes.every((n) => n.revision === item.head)
                            ? item.head
                            : draft.head || item.head,
                          notes,
                        });
                        setRelocate(-1);
                        setEdit(null);
                      }}
                    />
                  </>
                )}
              </Palette.Provider>
            </Modal.Content>
          </Modal>
          <Modal title="提交审查" open={form} onOpenChange={formSet}>
            <Modal.Content>
              <Palette.Provider value={c}>
                <Txt>
                  {item.title} #{item.n}
                </Txt>
                {draft.notes.map((n, i) => (
                  <Txt key={i}>
                    {n.path}:{n.line || n.old} · {n.body}
                  </Txt>
                ))}
                <Row>
                  {(["COMMENT", "APPROVED", "REQUEST_CHANGES"] as const).map(
                    (v, i) => (
                      <Button
                        key={v}
                        label={["评论", "批准", "要求修改"][i]}
                        disabled={self && v !== "COMMENT"}
                        active={draft.verdict === v}
                        onPress={() =>
                          save({
                            ...draft,
                            head: draft.head || item.head,
                            verdict: v,
                          })
                        }
                      />
                    ),
                  )}
                </Row>
                <Field
                  multiline
                  value={draft.summary}
                  placeholder="审查摘要"
                  onChangeText={(summary) =>
                    save({ ...draft, head: draft.head || item.head, summary })
                  }
                />
                <Button
                  label="提交到远端"
                  disabled={
                    busy ||
                    stale ||
                    (!draft.summary.trim() &&
                      !draft.notes.length &&
                      draft.verdict !== "APPROVED")
                  }
                  onPress={() =>
                    submit(
                      {
                        op: "review",
                        head: draft.head || item.head,
                        notes: draft.notes,
                        summary: draft.summary,
                        verdict: draft.verdict,
                      },
                      () => {
                        reset();
                        formSet(false);
                      },
                    )
                  }
                />
              </Palette.Provider>
            </Modal.Content>
          </Modal>
        </>
      )}
    </View>
  );
}
