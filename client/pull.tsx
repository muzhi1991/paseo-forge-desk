import { withoutWipPrefix } from "../shared/wip";
import React, { useContext, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../shared/contracts";
import { ForgeLinks } from "./markdown";
import {
  Action,
  Row,
  Txt,
  cacheKey,
  readCache,
  useLink,
  useColors,
} from "./ui";
import { ActionMenu } from "./menu";

function CommitRow({ row }: { row: api.Commit }) {
  const c = useColors(),
    { follow, repo } = useContext(ForgeLinks);
  const url =
    repo && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(row.sha)
      ? repo.replace(/\/$/, "") + "/commit/" + row.sha
      : row.url;
  return (
    <Pressable
      accessibilityRole="link"
      disabled={!url}
      onPress={() => follow(url)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 38,
        paddingVertical: 4,
        borderBottomWidth: 1,
        borderColor: c.border,
      }}
    >
      <Icon name="GitCommit" size={15} color={c.foregroundMuted} />
      <View style={{ flex: 1 }}>
        <Text numberOfLines={2} style={{ color: c.foreground, fontSize: 14 }}>
          {row.subject || "提交详情不可用"}
        </Text>
        {!!row.author && (
          <Txt muted size={11}>
            {row.author}
          </Txt>
        )}
      </View>
      <Text
        style={{ color: c.accent, fontSize: 12, fontVariant: ["tabular-nums"] }}
      >
        {row.sha.slice(0, 10)}
      </Text>
    </Pressable>
  );
}
export function CommitPage({
  page,
  setPage,
  item,
  target,
}: {
  page: number;
  setPage: (n: number) => void;
  item: api.Item;
  target: api.Target;
}) {
  const read = useRpc(api.commits);
  const q = useQuery({
    ...readCache,
    queryKey: [...cacheKey(target), "pr-commits", item.n, item.head, page],
    queryFn: () => read({ ...target, n: item.n, page }),
  });
  return (
    <View>
      {q.isLoading && <Txt muted>读取提交…</Txt>}
      {q.error && (
        <Action label="提交读取失败，重试" onPress={() => void q.refetch()} />
      )}
      {q.data?.map((row) => (
        <CommitRow key={row.sha} row={row} />
      ))}
      {q.data?.length === 0 && (
        <Txt muted>{page === 1 ? "暂无提交" : "已到最后一页"}</Txt>
      )}
      <Row>
        {page > 1 && (
          <Action label="上一页" onPress={() => setPage(page - 1)} />
        )}
        {!!q.data?.length && q.data.length >= 30 && (
          <Action label="下一页" onPress={() => setPage(page + 1)} />
        )}
      </Row>
    </View>
  );
}

function PushBatch({ ids, target }: { ids: string[]; target: api.Target }) {
  const read = useRpc(api.pushed);
  const q = useQuery({
    ...readCache,
    staleTime: Infinity,
    queryKey: [...cacheKey(target), "push-commits", ids],
    queryFn: () => read({ ...target, ids }),
  });
  const { repo } = useContext(ForgeLinks);
  return (
    <>
      {(
        q.data ??
        ids.map((sha) => ({
          sha,
          subject: q.isLoading ? "读取提交…" : "提交详情不可用",
          author: "",
          url: repo + "/commit/" + sha,
        }))
      ).map((row) => (
        <CommitRow row={row} key={row.sha} />
      ))}
      {q.error && (
        <Action label="重试读取提交" onPress={() => void q.refetch()} />
      )}
    </>
  );
}
export function PushList({
  ids,
  target,
}: {
  ids: string[];
  target: api.Target;
}) {
  const [count, setCount] = useState(5);
  return (
    <>
      {Array.from(
        { length: Math.ceil(Math.min(ids.length, count) / 5) },
        (_, i) => (
          <PushBatch
            key={ids[i * 5]}
            ids={ids.slice(i * 5, i * 5 + 5)}
            target={target}
          />
        ),
      )}
      {ids.length > count && (
        <Action
          label={"更多提交 · 剩余 " + (ids.length - count)}
          onPress={() => setCount(count + 5)}
        />
      )}
    </>
  );
}

const styles: Record<api.MergeStyle, string> = {
  merge: "创建合并提交",
  squash: "压缩合并",
  rebase: "变基合并",
  "rebase-merge": "变基并创建合并提交",
  "fast-forward-only": "仅快进合并",
};
const states: Record<string, string> = {
  success: "成功",
  pending: "等待中",
  partial: "按页显示",
  failure: "失败",
  error: "出错",
  warning: "警告",
};
function Checks({ item, target }: { item: api.Item; target: api.Target }) {
  const c = useColors();
  const [open, setOpen] = useState(true),
    [page, setPage] = useState(1),
    read = useRpc(api.checks),
    { follow } = useContext(ForgeLinks);
  const q = useQuery({
    ...readCache,
    queryKey: [...cacheKey(target), "pr-checks", item.head, page],
    queryFn: () => read({ ...target, head: item.head, page }),
    retry: false,
  });
  if (q.error)
    return (
      <Action label="检查结果读取失败，重试" onPress={() => void q.refetch()} />
    );
  if (!q.data) return <Txt muted>读取检查结果…</Txt>;
  if (!q.data.rows.length && page === 1)
    return <Txt muted>此提交暂无检查记录</Txt>;
  return (
    <View>
      <Action
        icon={open ? "ChevronDown" : "ChevronRight"}
        label={
          q.data.state === "success"
            ? "所有检查均成功"
            : "检查状态 · " + (states[q.data.state] || q.data.state)
        }
        onPress={() => setOpen(!open)}
      />
      {open && (
        <>
          {q.data.rows.map((s, i) => (
            <Row key={s.name + i}>
              <Icon
                name={
                  s.state === "success"
                    ? "Check"
                    : s.state === "pending"
                      ? "Clock"
                      : "CircleAlert"
                }
                size={16}
                color={
                  s.state === "success"
                    ? c.statusSuccess
                    : s.state === "failure" || s.state === "error"
                      ? c.statusDanger
                      : c.foregroundMuted
                }
              />
              <Txt>
                {s.name} · {states[s.state] || s.state}
              </Txt>
              {!!s.detail && (
                <Txt muted size={12}>
                  {s.detail}
                </Txt>
              )}
              {!!s.url && <Action label="详情" onPress={() => follow(s.url)} />}
            </Row>
          ))}
          <Row>
            {page > 1 && (
              <Action label="上一页检查" onPress={() => setPage(page - 1)} />
            )}
            {q.data.rows.length >= 30 && (
              <Action label="更多检查" onPress={() => setPage(page + 1)} />
            )}
          </Row>
        </>
      )}
    </View>
  );
}
export function MergeBox({
  item,
  target,
  methods,
  autoMerge,
  scheduled,
  canEditTitle,
  refresh,
  write,
  busy,
  submit,
}: {
  item: api.Item;
  target: api.Target;
  methods: api.MergeStyle[];
  autoMerge: boolean;
  scheduled: boolean;
  canEditTitle: boolean;
  refresh: () => void;
  write: boolean;
  busy: boolean;
  submit: (cmd: api.Command, done: () => void) => Promise<string | undefined>;
}) {
  const c = useColors(),
    [choice, choose] = useState<api.MergeStyle>(),
    [confirm, setConfirm] = useState<"now" | "afterChecks" | null>(null),
    [sent, setSent] = useState(false);
  const [mergeConflict, setMergeConflict] = useState(false);
  const [deleteSource, setDeleteSource] = useState(false),
    [guide, setGuide] = useState(false);
  const openWeb = useLink(item.url),
    readCleanup = useRpc(api.branchCleanup);
  const cleanup = useQuery({
    ...readCache,
    queryKey: [...cacheKey(target), "branch-cleanup", item.n, item.head],
    enabled: !!confirm && !!item.sourceBranch,
    queryFn: () => readCleanup({ ...target, n: item.n, head: item.head }),
    retry: false,
  });
  const query = useQueryClient();
  const readChecks = useRpc(api.checks);
  const monitor = autoMerge && item.state === "open" && !!item.head && !sent;
  const checks = useQuery({
    ...readCache,
    queryKey: [...cacheKey(target), "pr-checks", item.head, 1],
    queryFn: () => readChecks({ ...target, head: item.head, page: 1 }),
    enabled: monitor,
    retry: false,
    refetchInterval: monitor ? 10000 : false,
    refetchIntervalInBackground: false,
  });
  const [localSchedule, setLocalSchedule] = useState<boolean>();
  const waiting = monitor && (localSchedule ?? scheduled);
  const pending =
    monitor &&
    !!checks.data?.rows.length &&
    (checks.data.state !== "success" ||
      checks.data.rows.some((row) => row.state === "pending"));
  const unknownChecks = monitor && (checks.isPending || !!checks.error);
  React.useEffect(() => {
    if (
      confirm &&
      ((confirm === "afterChecks") !== pending || waiting || unknownChecks)
    ) {
      setConfirm(null);
      setDeleteSource(false);
    }
  }, [pending, waiting, unknownChecks, confirm]);
  React.useEffect(() => {
    if (localSchedule === scheduled) setLocalSchedule(undefined);
  }, [scheduled, localSchedule]);
  React.useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      void query.invalidateQueries({
        queryKey: [...cacheKey(target), "detail", item.n],
      });
    }, 10000);
    return () => clearInterval(timer);
  }, [
    waiting,
    query,
    item.n,
    target.connection,
    target.repo,
    target.workspaceId,
  ]);
  const cleanTitle = withoutWipPrefix(item.title);
  const canDelete = !!cleanup.data && !cleanup.data.reason && !cleanup.error;
  const blocked =
    item.state === "open" &&
    !waiting &&
    !item.draft &&
    (item.mergeable !== true || mergeConflict) &&
    !sent;
  const method = choice && methods.includes(choice) ? choice : methods[0];
  const reason =
    item.state === "merged" || sent
      ? "此 PR 已合并"
      : item.state === "closed"
        ? "此 PR 已关闭"
        : waiting
          ? "已预约，所有检测成功后自动合并"
          : item.draft
            ? "草稿 PR，等待标记为就绪"
            : item.mergeable !== true
              ? item.mergeable === false
                ? "分支暂时无法自动合并"
                : "合并状态尚未确定"
              : !write
                ? "当前账号没有合并权限"
                : !method
                  ? "仓库未提供可用的合并方式"
                  : "";
  return (
    <View
      style={{
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 6,
        padding: 10,
        gap: 6,
      }}
    >
      {item.state === "open" && !!item.head && (
        <Checks item={item} target={target} />
      )}
      <Txt bold>
        {reason ||
          (mergeConflict
            ? "上次尝试的合并方式存在冲突"
            : pending
              ? "检测尚未全部通过，可预约自动合并"
              : "此 PR 可以自动合并")}
      </Txt>
      {item.state === "open" && canEditTitle && cleanTitle !== null && (
        <Row>
          <Action
            label="删除 WIP 前缀"
            icon="Pencil"
            disabled={busy || !cleanTitle.trim()}
            onPress={() =>
              void submit({ op: "remove-wip", title: item.title }, () => {})
            }
          />
          {!cleanTitle.trim() && <Txt muted>请先为 PR 填写标题</Txt>}
        </Row>
      )}
      {waiting && write && (
        <Row>
          <Action
            label="取消自动合并"
            disabled={busy}
            onPress={() =>
              void submit({ op: "cancel-auto-merge", head: item.head }, () =>
                setLocalSchedule(false),
              )
            }
          />
        </Row>
      )}
      {blocked && (
        <View style={{ gap: 4 }}>
          <Row>
            <Action
              label="刷新合并状态"
              disabled={busy}
              onPress={() => {
                setMergeConflict(false);
                refresh();
              }}
            />
            <Action
              label="打开 PR 原页"
              icon="ExternalLink"
              onPress={() => void openWeb(item.url)}
            />
            {(item.mergeable === false || mergeConflict) && (
              <Action
                label="冲突处理说明"
                icon={guide ? "ChevronUp" : "ChevronDown"}
                onPress={() => setGuide(!guide)}
              />
            )}
          </Row>
          {guide && (
            <Txt muted>
              若原页提示冲突，在本地切换到源分支 {item.sourceBranch}
              ，合入目标分支 {item.baseBranch}{" "}
              的最新提交。逐文件解决冲突、提交并推回源分支，然后刷新这里。
            </Txt>
          )}
        </View>
      )}
      {!reason &&
        method &&
        (confirm && (confirm === "afterChecks") === pending ? (
          <>
            <Txt>
              {styles[method]} · {item.branch} · {item.head.slice(0, 10)}
            </Txt>
            {pending && (
              <Txt muted>
                由 Forgejo 在检测成功后自动合并，关闭 Paseo 后仍会执行。
              </Txt>
            )}
            {item.sourceBranch && (
              <View style={{ gap: 2 }}>
                <Pressable
                  accessibilityRole="checkbox"
                  aria-checked={canDelete && deleteSource}
                  accessibilityLabel={
                    "合并后删除源分支 " +
                    item.sourceRepo +
                    " / " +
                    item.sourceBranch
                  }
                  accessibilityState={{
                    checked: canDelete && deleteSource,
                    disabled: !canDelete || busy,
                  }}
                  disabled={!canDelete || busy}
                  onPress={() => setDeleteSource(!deleteSource)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    minHeight: 40,
                  }}
                >
                  <Text
                    style={{
                      color: canDelete ? c.foreground : c.foregroundMuted,
                    }}
                  >
                    {canDelete && deleteSource ? "☑" : "☐"}
                  </Text>
                  <Text
                    style={{
                      flexShrink: 1,
                      color: canDelete ? c.foreground : c.foregroundMuted,
                    }}
                  >
                    合并后删除源分支 {item.sourceRepo} / {item.sourceBranch}
                  </Text>
                </Pressable>
                {cleanup.isLoading ? (
                  <Txt muted>正在检查源分支…</Txt>
                ) : cleanup.error ? (
                  <Action
                    label="无法核对删除权限，重试"
                    onPress={() => void cleanup.refetch()}
                  />
                ) : cleanup.data?.reason ? (
                  <Txt muted>{cleanup.data.reason}</Txt>
                ) : null}
              </View>
            )}
            <Row>
              <Action
                label="取消"
                disabled={busy}
                onPress={() => setConfirm(null)}
              />
              <Action
                primary
                label={pending ? "确认预约自动合并" : "确认合并"}
                disabled={busy || unknownChecks}
                onPress={() => {
                  setConfirm(null);
                  void submit(
                    {
                      op: "merge",
                      ...(pending ? { whenChecksSucceed: true } : {}),
                      method,
                      head: item.head,
                      ...(canDelete && deleteSource
                        ? { deleteSource: true }
                        : {}),
                    },
                    () => (pending ? setLocalSchedule(true) : setSent(true)),
                  ).then((error) =>
                    setMergeConflict(!!error?.includes("存在内容冲突")),
                  );
                }}
              />
            </Row>
          </>
        ) : (
          <Row>
            <Action
              primary
              label={styles[method] + (pending ? "（当检测成功时）" : "")}
              icon="GitMerge"
              disabled={busy || unknownChecks}
              onPress={() => {
                setDeleteSource(false);
                setConfirm(pending ? "afterChecks" : "now");
              }}
            />
            {methods.length > 1 && (
              <ActionMenu
                icon="ChevronDown"
                label="选择合并方式"
                disabled={busy}
                options={() => ({
                  entries: methods.map((m) => ({
                    label: styles[m],
                    icon: m === method ? "Check" : "GitMerge",
                    run: () => choose(m),
                  })),
                })}
              />
            )}
          </Row>
        ))}
    </View>
  );
}
