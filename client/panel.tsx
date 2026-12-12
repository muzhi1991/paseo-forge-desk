import { ActionsPage } from "./actions";
import { RepoPicker } from "./repoPicker";
import { CommitPage, MergeBox } from "./pull";
import type { ReadingMark, ReadingNavigation } from "./useReadingWindow";
import { timelinePageSize } from "../shared/timeline";
import {
  ThreadNavigation,
  type ThreadNavigationHandle,
} from "./ThreadNavigation";
import { commitLink, itemLink } from "../shared/links";
import { ForgeLinks, ForgeMarkdown } from "./markdown";
import { useReplyViewport } from "./useReplyViewport";
import { ActionMenu, MenuHost, PickerPage } from "./menu";
import { Action, uncertainWrite } from "./ui";
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { Icon, ScrollView, useToast, Modal } from "@getpaseo/plugin/client/ui";
import {
  useRpc,
  useTabState,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import * as api from "../shared/contracts";
import {
  Button,
  Row,
  Field,
  Txt,
  Palette,
  useColors,
  useDebounce,
  useLink,
  cacheKey,
  readCache,
} from "./ui";
import { Review } from "./review";
import { Discussion } from "./discussion";
function ItemHeading({ item, wide }: { item: api.Item; wide: boolean }) {
  const c = useColors();
  const badge = {
    open: { label: "开放", color: c.statusSuccess },
    closed: { label: "已关闭", color: c.statusDanger },
    merged: { label: "已合并", color: "#a371d4" },
  }[item.state];
  return (
    <Text
      selectable
      accessibilityRole="header"
      style={{
        color: c.foreground,
        fontSize: wide ? 20 : 17,
        lineHeight: wide ? 28 : 24,
        fontWeight: "600",
      }}
    >
      <Text
        accessibilityLabel={"状态：" + badge.label}
        style={{
          color: badge.color,
          backgroundColor: c.surface2,
          borderRadius: 10,
          fontSize: 13,
          fontWeight: "600",
        }}
      >
        {`\u00a0${badge.label}\u00a0`}
      </Text>{" "}
      <Text
        style={{
          color: c.foregroundMuted,
          fontSize: wide ? 16 : 14,
          fontWeight: "500",
        }}
      >
        {item.kind === "pull" ? "PR" : "Issue"} #{item.n}
      </Text>{" "}
      {item.title}
    </Text>
  );
}
const fileSelection = z.object({ page: z.number(), path: z.string() });
const initialFile = { page: 1, path: "" };
const historyEntry = z.object({
  commit: z
    .string()
    .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i)
    .optional(),
  file: fileSelection.optional(),
  n: z.number(),
  kind: z.enum(["issue", "pull"]),
  view: z.enum(["discussion", "commits", "files"]),
  offset: z.number(),
  mark: z.object({ key: z.string(), within: z.number() }).optional(),
  focusedComment: z.number().optional(),
});
const historyLimit = 50;
const persisted = z.object({
  editScope: z.string().optional(),
  browse: z.boolean().optional(),
  selectionScope: z.string().optional(),
  connection: z.string(),
  repo: z.string(),
  nav: z
    .record(
      z.string(),
      z.object({
        mode: z.enum(["issue", "pull", "milestone", "actions"]),
        state: z.enum(["open", "closed"]),
        search: z.string(),
        page: z.number(),
        msPage: z.number(),
        runId: z.number().optional(),
        history: historyEntry.array().optional(),
        listOffset: z.number().optional(),
        hideList: z.boolean().optional(),
        focusedComment: z.number().optional(),
        commit: z
          .string()
          .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i)
          .optional(),
        file: fileSelection.optional(),
        filter: z.number(),
        selected: z
          .object({ n: z.number(), kind: z.enum(["issue", "pull"]) })
          .nullable(),
        view: z.enum(["discussion", "commits", "files"]),
      }),
    )
    .optional(),
  drafts: z.record(z.string(), z.string()),
  reviews: z.record(
    z.string(),
    z.object({
      head: z.string(),
      summary: z.string(),
      notes: api.note.array(),
      verdict: z.enum(["COMMENT", "APPROVED", "REQUEST_CHANGES"]),
    }),
  ),
});
const empty = { connection: "", repo: "", drafts: {}, reviews: {} };
export function Panel(props: PluginWorkspacePanelProps) {
  const [width, setWidth] = useState(0),
    [prefs, saveTabState] = useTabState<Prefs>(props.tab, persisted, empty);
  // Older hosts expose tab state but do not supply a stable tab ID.
  const [fallbackScope] = useState(
    () =>
      `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
  );
  const hostTabId =
    "id" in props.tab && typeof props.tab.id === "string"
      ? props.tab.id
      : undefined;
  const editScope = hostTabId ?? prefs.editScope ?? fallbackScope;
  const save = useCallback(
    (next: Prefs) => {
      // Paseo validates tab state before serialization, so omit undefined fields here.
      const state = hostTabId ? next : { ...next, editScope };
      saveTabState(JSON.parse(JSON.stringify(state)) as Prefs);
    },
    [saveTabState, hostTabId, editScope],
  );
  useEffect(() => {
    if (!hostTabId && !prefs.editScope) save(prefs);
  }, [hostTabId, prefs, save]);
  const modified =
    Object.values(prefs.drafts).some((s) => !!s.trim()) ||
    Object.values(prefs.reviews).some(
      (r) => !!r.summary.trim() || r.notes.length > 0,
    );
  useEffect(() => {
    props.tab.setModified(modified);
  }, [modified, props.tab.setModified]);
  const read = useRpc(api.targets),
    q = useQuery({
      ...readCache,
      queryKey: ["forge-desk-targets", props.workspaceId, props.revision],
      queryFn: () => read({ workspaceId: props.workspaceId }),
    });
  const scope = JSON.stringify([
    props.workspaceId,
    q.data?.preferred?.connection,
    q.data?.preferred?.repo,
  ]);
  const selected =
    (prefs.selectionScope === scope &&
      (q.data?.choices.find(
        (x) => x.connection === prefs.connection && x.repo === prefs.repo,
      ) ||
        (prefs.browse &&
          q.data?.connections?.includes(prefs.connection) && {
            connection: prefs.connection,
            repo: prefs.repo,
            browse: true,
          }))) ||
    q.data?.preferred;
  const picker = (
    <ActionMenu
      label="选择远端仓库"
      icon="ChevronDown"
      options={() => ({
        entries: [],
        keepOnResize: true,
        content: (close) => (
          <RepoPicker
            choices={q.data?.choices ?? []}
            modules={q.data?.submodules ?? []}
            connections={q.data?.connections ?? []}
            selected={selected}
            choose={(r, browse) => {
              close();
              save({ ...prefs, ...r, browse, selectionScope: scope });
            }}
            refresh={() => {
              close();
              save({
                ...prefs,
                browse: false,
                selectionScope: "",
                repo: "",
                connection: "",
              });
              void q.refetch();
            }}
          />
        ),
      })}
    />
  );
  return (
    <Palette.Provider value={props.theme.colors}>
      <View
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={{
          flex: 1,
          minHeight: 0,
          padding: 8,
          gap: 6,
          backgroundColor: props.theme.colors.surface0,
        }}
      >
        <MenuHost
          key={JSON.stringify([
            props.workspaceId,
            selected?.connection,
            selected?.repo,
          ])}
        >
          {q.error && (
            <Row>
              <Txt>{String(q.error)}</Txt>
              <Button label="重试连接" onPress={() => void q.refetch()} />
            </Row>
          )}
          {q.isLoading && <Txt muted>读取连接…</Txt>}
          {!selected && q.data && (
            <Row>
              <Txt>
                {q.data.choices.length
                  ? "选择远端仓库"
                  : "未找到匹配的 Git remote。请检查工作区 remote，并在「设置 → 插件 → Forge Desk」中配置连接。"}
              </Txt>
              {picker}
            </Row>
          )}
          {selected && (
            <Desk
              key={[props.workspaceId, selected.connection, selected.repo].join(
                "/",
              )}
              target={{
                workspaceId: props.workspaceId,
                connection: selected.connection,
                repo: selected.repo,
                browse:
                  prefs.browse &&
                  prefs.selectionScope === scope &&
                  prefs.repo === selected.repo &&
                  prefs.connection === selected.connection,
              }}
              tabId={editScope}
              picker={picker}
              wide={width >= 700}
              width={width}
              prefs={prefs}
              save={save}
            />
          )}
        </MenuHost>
      </View>
    </Palette.Provider>
  );
}
type Prefs = z.infer<typeof persisted>;
function Desk({
  tabId,
  picker,
  target,
  wide,
  width,
  prefs,
  save,
}: {
  tabId: string;
  picker: React.ReactNode;
  target: api.Target;
  wide: boolean;
  width: number;
  prefs: Prefs;
  save: (s: Prefs) => void;
}) {
  const c = useColors(),
    toast = useToast(),
    qc = useQueryClient(),
    key = cacheKey(target);
  const navKey = JSON.stringify(key),
    nav = prefs.nav?.[navKey];
  const [mode, setMode] = useState<"issue" | "pull" | "milestone" | "actions">(
      nav?.mode || "issue",
    ),
    [state, setState] = useState<"open" | "closed">(nav?.state || "open"),
    [search, setSearch] = useState(nav?.search || ""),
    [page, setPage] = useState(nav?.page || 1),
    [runId, setRunId] = useState(nav?.runId),
    [msPage, setMsPage] = useState(nav?.msPage || 1),
    [filter, setFilter] = useState(nav?.filter || 0),
    [selected, select] = useState<{ n: number; kind: api.Item["kind"] } | null>(
      nav?.selected || null,
    ),
    [view, setView] = useState<"discussion" | "commits" | "files">(
      nav?.view || "discussion",
    ),
    [commit, setCommit] = useState(nav?.commit),
    [file, setFile] = useState(nav?.file ?? initialFile),
    [hideList, setHideList] = useState(nav?.hideList ?? false);
  const [form, edit] = useState<api.Milestone | null>(null),
    [unknownReview, setUnknownReview] = useState(0),
    [busy, setBusy] = useState(false),
    lock = useRef(false);
  const [history, setHistory] = useState(() =>
    (nav?.history ?? []).slice(-historyLimit),
  );
  const [commentAnchor, setCommentAnchor] = useState<{
    id: number;
    focused: boolean;
  } | null>(
    nav?.focusedComment ? { id: nav.focusedComment, focused: true } : null,
  );
  const focusedComment = commentAnchor?.focused ? commentAnchor.id : undefined;
  const listOffset = useRef(nav?.listOffset ?? 0);
  const listRestore = useRef<number | null>(listOffset.current);
  const listScroll = useRef<React.ElementRef<typeof ScrollView>>(null);
  const listVisible = !selected || (wide && !hideList);
  useEffect(() => {
    const next = {
      mode,
      state,
      search,
      page,
      msPage,
      runId,
      filter,
      selected,
      view,
      history,
      file,
      listOffset: listOffset.current,
      hideList,
      focusedComment,
      commit,
    };
    if (JSON.stringify(nav) !== JSON.stringify(next))
      save({ ...prefs, nav: { ...prefs.nav, [navKey]: next } });
  }, [
    mode,
    state,
    search,
    page,
    msPage,
    runId,
    filter,
    selected,
    view,
    history,
    file,
    focusedComment,
    commit,
    hideList,
  ]);
  const ident = useRpc(api.identity),
    list = useRpc(api.list),
    markRead = useRpc(api.markItemRead),
    getUnread = useRpc(api.unreadItems),
    countItems = useRpc(api.listCounts),
    get = useRpc(api.detail),
    resolvePull = useRpc(api.commitPull),
    readCommits = useRpc(api.commits),
    milestones = useRpc(api.milestones),
    write = useRpc(api.mutate),
    q = useDebounce(search);
  const who = useQuery({
      ...readCache,
      queryKey: [...key, "me"],
      queryFn: () => ident(target),
    }),
    openLink = useLink(who.data?.url || "");
  const notifications = useQuery({
    ...readCache,
    queryKey: [...key, "unread-threads"],
    enabled: !!selected || mode === "issue" || mode === "pull",
    queryFn: () => getUnread(target),
    retry: false,
    refetchInterval: (query) =>
      !listVisible || query.state.status === "error" ? false : 60_000,
    refetchIntervalInBackground: false,
  });
  const unread = useMemo(
    () => new Set(notifications.data?.map((thread) => thread.n)),
    [notifications.data],
  );
  const counts = useQuery({
    ...readCache,
    queryKey: [...key, "list-counts", state, q, filter],
    enabled: listVisible,
    queryFn: () => countItems({ ...target, state, q, milestone: filter }),
  });
  const rows = useQuery({
    ...readCache,
    queryKey: listVisible
      ? [...key, "list", mode, state, q, page, filter]
      : [...key, "list-hidden"],
    enabled: listVisible && (mode === "issue" || mode === "pull"),
    queryFn: () =>
      list({
        ...target,
        kind: mode === "pull" ? "pull" : "issue",
        state,
        q,
        page,
        milestone: filter,
      }),
  });
  const ms = useQuery({
    ...readCache,
    queryKey: [
      ...key,
      "ms",
      listVisible && mode === "milestone" ? msPage : null,
    ],
    enabled: listVisible && mode === "milestone",
    queryFn: () => milestones({ ...target, page: msPage }),
  });
  const detail = useQuery({
      ...readCache,
      // Forgejo and Gitea share a number space for issues and PRs.
      queryKey: [...key, "detail", selected?.n],
      enabled: !!selected,
      queryFn: () => get({ ...target, ...selected! }),
    }),
    item = detail.data;
  const readVisit = useRef<string | undefined>(undefined);
  const visit = selected && JSON.stringify([navKey, selected.n]);
  useEffect(() => {
    if (!visit || readVisit.current !== visit) readVisit.current = undefined;
    if (
      !visit ||
      readVisit.current ||
      !who.data ||
      !detail.isSuccess ||
      item?.n !== selected?.n ||
      !notifications.data
    )
      return;
    readVisit.current = visit;
    const thread = notifications.data.find((entry) => entry.n === selected?.n);
    if (!thread) return;
    const queryKey = [...key, "unread-threads"];
    void markRead({ ...target, ...thread })
      .then((marked) => {
        if (marked) {
          qc.setQueryData<api.UnreadThread[]>(queryKey, (old) =>
            old?.filter(
              (entry) =>
                entry.id !== thread.id || entry.updated !== thread.updated,
            ),
          );
        }
        void qc.invalidateQueries({ queryKey });
      })
      .catch(() => {
        toast.error("未能同步已读状态，再次打开该条目时会重试。");
      });
  }, [
    visit,
    who.data,
    detail.isSuccess,
    item?.n,
    selected?.n,
    notifications.data,
    key,
    markRead,
    qc,
    target,
    toast,
  ]);
  function draftKey(saved: Record<string, unknown>) {
    const keyFor = (kind: api.Item["kind"] | undefined) =>
      JSON.stringify([...key, who.data?.login, kind, selected?.n]);
    const canonical = keyFor(item?.kind ?? selected?.kind);
    if (item?.kind !== "pull") return canonical;
    // Older versions could save a PR draft under "issue" after a shorthand link.
    const legacy = keyFor("issue");
    return legacy in saved &&
      (!(canonical in saved) || selected?.kind === "issue")
      ? legacy
      : canonical;
  }
  const commentKey = draftKey(prefs.drafts),
    reviewKey = draftKey(prefs.reviews);
  const refresh = () => qc.invalidateQueries({ queryKey: key, type: "active" });
  const detailHeight = useRef(0);
  const offset = useRef(0),
    restore = useRef<number | null>(null),
    restoreMark = useRef<ReadingMark | null>(null);
  function openItem(
    n: number,
    kind: api.Item["kind"],
    nextView: typeof view = "discussion",
    commentId?: number,
    nextCommit?: string,
  ) {
    const samePage =
      selected?.n === n && view === nextView && commit === nextCommit;
    if (samePage && !commentId) return;
    jumpToken.current++;
    setJumping(false);
    if (selected) {
      const entry = {
        ...selected,
        ...(commentAnchor?.focused ? { focusedComment: commentAnchor.id } : {}),
        view,
        ...(view === "files" || view === "commits" ? { file } : {}),
        commit,
        offset: restore.current ?? offset.current,
        mark: restoreMark.current ?? readingNav.current?.mark() ?? undefined,
      };
      setHistory((previous) => [...previous.slice(1 - historyLimit), entry]);
    }
    if (!samePage) choose(n, kind);
    restore.current = null;
    restoreMark.current = null;
    setView(nextView);
    setCommit(nextCommit);
    if (commentId) {
      const inTimeline =
        samePage &&
        !commentAnchor?.focused &&
        qc
          .getQueryData<{ pages: api.Event[][] }>([
            ...key,
            "timeline",
            n,
            timelinePageSize,
          ])
          ?.pages.some((page) =>
            page.some((event) => event.commentId === commentId),
          );
      setCommentAnchor({ id: commentId, focused: !inTimeline });
    } else setCommentAnchor(null);
  }
  async function follow(raw: string) {
    const repo = who.data?.url;
    if (!repo) return;
    const page = item?.url || repo.replace(/\/+$/, "") + "/",
      to = itemLink(raw, repo, page);
    const revision = commitLink(raw, repo, page);
    if (revision && selected) {
      let pull = revision.pull ?? (item?.kind === "pull" ? item.n : null);
      if (!pull) {
        const token = ++jumpToken.current;
        const timeline = qc.getQueryData<{ pages: api.Event[][] }>([
          ...key,
          "timeline",
          selected.n,
          timelinePageSize,
        ]);
        const related = [
          ...new Set(
            (timeline?.pages.flat() ?? []).flatMap((event) => {
              const link = event.targetUrl && itemLink(event.targetUrl, repo);
              return link && link.kind === "pull" ? [link.n] : [];
            }),
          ),
        ].slice(-6);
        try {
          pull = await qc.fetchQuery({
            queryKey: [...key, "commit-pull", revision.sha, related],
            queryFn: () =>
              resolvePull({ ...target, sha: revision.sha, related }),
            staleTime: 60_000,
            retry: false,
          });
        } catch {
          if (token === jumpToken.current)
            toast.error("未能查询关联 PR，已打开提交差异。");
        }
        if (token !== jumpToken.current) return;
      }
      openItem(
        pull ?? selected.n,
        pull ? "pull" : selected.kind,
        "files",
        undefined,
        revision.sha,
      );
    } else if (to) openItem(to.n, to.kind, to.view, to.commentId);
    else void openLink(raw, page);
  }
  function choose(n: number, kind: api.Item["kind"]) {
    setCommentAnchor(null);
    setFile(initialFile);
    setCommit(undefined);
    offset.current = 0;
    restore.current = null;
    restoreMark.current = null;
    select({ n, kind });
    setView("discussion");
  }
  async function change(command: api.Command, success: () => void) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await write({
        ...target,
        n: selected?.n || 1,
        kind: item?.kind || selected?.kind || "issue",
        command,
      });
      success();
    } catch (e) {
      toast.error(String(e));
      if (command.op === "review" && uncertainWrite(e))
        setUnknownReview(selected!.n);
      return String(e);
    } finally {
      lock.current = false;
      setBusy(false);
      void qc.invalidateQueries({ queryKey: key });
    }
  }
  const replyViewport = useReplyViewport(
    JSON.stringify([navKey, selected?.kind, selected?.n, view]),
  );
  const detailScroll = replyViewport.scroll;
  const readingNavigation = useRef<ThreadNavigationHandle>(null);
  const readingNav = useRef<ReadingNavigation>(null);
  function adjustScroll(delta: number) {
    if (
      replyViewport.isFocused ||
      restore.current !== null ||
      restoreMark.current
    )
      return;
    lastInput.current = { direction: 0, at: 0 };
    const y = Math.max(0, offset.current + delta);
    offset.current = y;
    detailScroll.current?.scrollTo({ y, animated: false });
  }
  function recover(
    offsetFor: (key: string) => number | undefined,
    settled: boolean,
  ) {
    const mark = restoreMark.current;
    if (!mark) return false;
    const start = offsetFor(mark.key);
    if (start === undefined && !settled) return true;
    const y =
      start === undefined
        ? (restore.current ?? 0)
        : Math.max(0, start + mark.within);
    restoreMark.current = null;
    restore.current = null;
    offset.current = y;
    detailScroll.current?.scrollTo({ y, animated: false });
    return true;
  }
  const touchY = useRef<number | null>(null);
  const lastInput = useRef({ direction: 0, at: 0 });
  function intent(delta: number) {
    if (Math.abs(delta) < 2) return;
    const direction = Math.sign(delta);
    lastInput.current = { direction, at: Date.now() };
    readingNav.current?.viewport(
      offset.current,
      detailHeight.current,
      direction,
    );
  }
  useEffect(() => {
    lastInput.current = { direction: 0, at: 0 };
    if (Platform.OS !== "web") return;
    const node = detailScroll.current?.getScrollableNode?.();
    if (!node?.addEventListener) return;
    const wheel = (event: { deltaY: number }) => intent(event.deltaY);
    const keys = (event: { key: string; target: { tagName?: string } }) => {
      if (["INPUT", "TEXTAREA"].includes(event.target.tagName ?? "")) return;
      if (["ArrowDown", "PageDown", " "].includes(event.key)) intent(10);
      if (["ArrowUp", "PageUp"].includes(event.key)) intent(-10);
    };
    type WebTouch = { touches: ArrayLike<{ clientY: number }> };
    let previousY: number | undefined;
    const touchStart = (event: WebTouch) => {
      previousY = event.touches[0]?.clientY;
    };
    const touchMove = (event: WebTouch) => {
      const y = event.touches[0]?.clientY;
      if (previousY !== undefined && y !== undefined) intent(previousY - y);
      previousY = y;
    };
    node.addEventListener("touchstart", touchStart, { passive: true });
    node.addEventListener("touchmove", touchMove, { passive: true });
    const old = node.style.overflowAnchor;
    node.style.overflowAnchor = "none";
    node.addEventListener("wheel", wheel, { passive: true });
    node.addEventListener("keydown", keys);
    return () => {
      node.style.overflowAnchor = old;
      node.removeEventListener("touchstart", touchStart);
      node.removeEventListener("touchmove", touchMove);
      node.removeEventListener("wheel", wheel);
      node.removeEventListener("keydown", keys);
    };
  }, [selected?.n, selected?.kind, view, focusedComment]);
  const [jumping, setJumping] = useState(false);
  const jumpToken = useRef(0);
  useEffect(() => {
    setJumping(false);
    return () => {
      jumpToken.current++;
    };
  }, [selected?.n, selected?.kind, view]);
  async function jumpToEnd() {
    setCommentAnchor(null);
    const token = ++jumpToken.current;
    const current = () => token === jumpToken.current;
    setJumping(true);
    try {
      await readingNav.current?.loadToEnd?.(current);
      if (current())
        requestAnimationFrame(() => {
          if (current()) detailScroll.current?.scrollToEnd({ animated: true });
        });
    } catch (e) {
      if (current()) toast.error(String(e));
    } finally {
      if (current()) setJumping(false);
    }
  }
  const backLabel = history.length ? "返回上一页" : "返回列表";
  function goBack() {
    jumpToken.current++;
    setJumping(false);
    const prev = history.at(-1);
    if (prev) {
      setHistory((previous) => previous.slice(0, -1));
      const previousAnchor = prev.focusedComment
        ? { id: prev.focusedComment, focused: true }
        : null;
      setCommentAnchor(previousAnchor);
      restoreMark.current = prev.mark ?? null;
      if (
        prev.n === selected?.n &&
        prev.view === view &&
        prev.commit === commit
      ) {
        restore.current =
          !!commentAnchor?.focused !== !!previousAnchor?.focused
            ? prev.offset
            : null;
        readingNav.current?.viewport(prev.offset, detailHeight.current);
        detailScroll.current?.scrollTo({ y: prev.offset, animated: false });
        return;
      }
      choose(prev.n, prev.kind);
      setCommentAnchor(previousAnchor);
      setView(prev.view);
      setCommit(prev.commit);
      setFile(prev.file ?? initialFile);
      // A cold thread can have fewer loaded pages. Start at its header in that case.
      const warm =
        qc.getQueryData([...key, "detail", prev.n]) &&
        (prev.view !== "discussion" ||
          (prev.focusedComment &&
            qc.getQueryData([
              ...key,
              "comment",
              prev.n,
              prev.focusedComment,
            ])) ||
          qc.getQueryData([...key, "timeline", prev.n, timelinePageSize]));
      restore.current = warm ? prev.offset : null;
      restoreMark.current = warm ? (prev.mark ?? null) : null;
      return;
    }
    goHome();
  }
  function goHome() {
    setCommentAnchor(null);
    setHistory([]);
    if (!listVisible) listRestore.current = listOffset.current;
    select(null);
  }
  const writable = who.data?.write && !who.data.archived;
  const newMs: api.Milestone = {
    id: 0,
    title: "",
    description: "",
    state: "open",
    due: "",
    open: 0,
    closed: 0,
  };
  const homeLabel =
    "返回" +
    { issue: "议题", pull: "PR", milestone: "里程碑", actions: "Actions" }[
      mode
    ] +
    "首页";
  const repoControl = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexShrink: 1,
        minWidth: 0,
      }}
    >
      <Action
        label={target.repo}
        accessibilityLabel={homeLabel}
        icon="GitFork"
        onPress={goHome}
      />
      {picker}
    </View>
  );
  const repoHeader = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        justifyContent: wide ? "flex-start" : "space-between",
      }}
    >
      {wide && selected && (
        <Action
          iconOnly
          label={hideList ? "展开列表" : "收起列表"}
          icon={hideList ? "PanelLeftOpen" : "PanelLeftClose"}
          onPress={() => {
            if (!hideList) listRestore.current = listOffset.current;
            setHideList(!hideList);
          }}
        />
      )}
      {repoControl}
      {who.data && (
        <Text
          numberOfLines={1}
          style={{ color: c.foregroundMuted, fontSize: 12, maxWidth: "40%" }}
        >
          {who.data.login}
          {who.data.archived ? " · 已归档" : ""}
        </Text>
      )}
    </View>
  );
  const navigation = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        borderBottomWidth: 1,
        borderColor: c.border,
      }}
    >
      <Action
        label={backLabel}
        icon="ChevronLeft"
        iconOnly={!wide}
        onPress={goBack}
      />
      {!wide && (
        <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>
          {repoControl}
        </View>
      )}
      <Action
        label="刷新"
        icon="RefreshCw"
        iconOnly
        onPress={() => void refresh()}
      />
      {item && (
        <Action
          label="打开原网页"
          icon="ExternalLink"
          iconOnly
          onPress={() =>
            void openLink(
              commit && who.data
                ? item.kind === "pull"
                  ? item.url + "/commits/" + commit
                  : who.data.url + "/commit/" + commit
                : item.url,
            )
          }
        />
      )}
    </View>
  );
  const listView = listVisible && (
    <ScrollView
      ref={listScroll}
      onScroll={(e) => {
        listOffset.current = Math.max(0, e.nativeEvent.contentOffset.y);
      }}
      scrollEventThrottle={64}
      onScrollBeginDrag={() => {
        listRestore.current = null;
      }}
      onContentSizeChange={() => {
        if (
          listRestore.current !== null &&
          (mode === "milestone" ? ms.data : rows.data)
        ) {
          listScroll.current?.scrollTo({
            y: listRestore.current,
            animated: false,
          });
          listRestore.current = null;
        }
      }}
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1 }}
      contentContainerStyle={{ gap: 8, padding: 5 }}
    >
      {!wide && repoHeader}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          borderBottomWidth: 1,
          borderColor: c.border,
        }}
      >
        {(["issue", "pull", "milestone", "actions"] as const).map((m, i) => (
          <Pressable
            key={m}
            accessibilityRole="tab"
            aria-selected={mode === m}
            accessibilityState={{ selected: mode === m }}
            onPress={() => {
              setHistory([]);
              setMode(m);
              setPage(1);
              if (m === "milestone") setFilter(0);
              select(null);
            }}
            style={{
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: width < 360 ? 4 : 8,
              minHeight: 40,
              borderBottomWidth: 2,
              borderColor: mode === m ? c.accent : "transparent",
            }}
          >
            <Text
              style={{
                fontSize: 14,
                fontWeight: mode === m ? "600" : "400",
                color: mode === m ? c.foreground : c.foregroundMuted,
              }}
            >
              {["议题", "PR", "里程碑", "Actions"][i]}
              {(m === "issue" || m === "pull") && counts.data?.[m] != null && (
                <Text style={{ fontSize: 12, color: c.foregroundMuted }}>
                  {" "}
                  {counts.data[m]}
                </Text>
              )}
            </Text>
          </Pressable>
        ))}
        <View style={{ flex: 1 }} />
        <Action
          label="刷新"
          icon="RefreshCw"
          iconOnly
          onPress={() => void refresh()}
        />
      </View>
      {mode === "actions" ? (
        <ActionsPage
          target={target}
          writable={!!writable}
          selected={runId}
          select={setRunId}
          page={page}
          setPage={setPage}
        />
      ) : mode === "milestone" ? (
        <>
          {writable && (
            <Button label="新建里程碑" onPress={() => edit(newMs)} />
          )}
          {ms.error && <Txt>{String(ms.error)}</Txt>}
          {ms.data?.map((m) => (
            <View
              key={m.id}
              style={{
                borderBottomWidth: 1,
                borderColor: c.border,
                padding: 8,
                gap: 4,
              }}
            >
              <Txt bold>{m.title}</Txt>
              <Txt muted>
                {m.state} · {m.closed}/{m.closed + m.open} 已关闭 ·{" "}
                {m.due || "无截止日期"}
              </Txt>
              <ForgeMarkdown>{m.description}</ForgeMarkdown>
              <Row>
                <Button
                  label="关联议题"
                  onPress={() => {
                    setFilter(m.id);
                    setMode("issue");
                    setPage(1);
                  }}
                />
                <Button
                  label="关联 PR"
                  onPress={() => {
                    setFilter(m.id);
                    setMode("pull");
                    setPage(1);
                  }}
                />
                {writable && <Button label="编辑" onPress={() => edit(m)} />}
              </Row>
            </View>
          ))}
          <Pages page={msPage} next={!!ms.data?.length} set={setMsPage} />
        </>
      ) : (
        <>
          <View
            style={{
              flexDirection: "row",
              gap: 6,
              alignItems: "center",
              paddingHorizontal: 8,
              borderRadius: 6,
              backgroundColor: c.surface1,
            }}
          >
            <Icon name="Search" size={15} color={c.foregroundMuted} />
            <Field
              placeholder="搜索标题或 #编号"
              value={search}
              onChangeText={(s) => {
                setSearch(s);
                setPage(1);
              }}
              style={{
                flex: 1,
                borderWidth: 0,
                paddingVertical: 6,
                backgroundColor: "transparent",
              }}
            />
          </View>
          <Row>
            <View
              style={{
                flexDirection: "row",
                alignSelf: "flex-start",
                borderRadius: 6,
                padding: 2,
                backgroundColor: c.surface1,
              }}
            >
              {(["open", "closed"] as const).map((s) => (
                <Pressable
                  key={s}
                  accessibilityRole="button"
                  accessibilityState={{ selected: state === s }}
                  onPress={() => {
                    setState(s);
                    setPage(1);
                  }}
                  style={{
                    paddingHorizontal: 12,
                    minHeight: 30,
                    justifyContent: "center",
                    borderRadius: 4,
                    backgroundColor: state === s ? c.surface2 : "transparent",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: state === s ? "600" : "400",
                      color: state === s ? c.foreground : c.foregroundMuted,
                    }}
                  >
                    {s === "open" ? "开放" : "已关闭"}
                  </Text>
                </Pressable>
              ))}
            </View>
            {filter > 0 && (
              <Button
                label="清除里程碑筛选"
                onPress={() => {
                  setFilter(0);
                  setPage(1);
                }}
              />
            )}
          </Row>
          {notifications.isError && (
            <Txt muted size={12}>
              未能读取通知，刷新可重试
            </Txt>
          )}
          {rows.isLoading && <Txt muted>加载中…</Txt>}
          {rows.error && <Txt>{String(rows.error)}</Txt>}
          {rows.data?.length === 0 && <Txt muted>没有符合条件的条目</Txt>}
          <View>
            {rows.data?.map((row) => (
              <Pressable
                key={row.n}
                accessibilityRole="button"
                accessibilityLabel={
                  "#" +
                  row.n +
                  " " +
                  row.title +
                  (unread.has(row.n) ? "，有未读更新" : "")
                }
                onPress={() => {
                  setHistory([]);
                  choose(row.n, row.kind);
                }}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  gap: 10,
                  alignItems: "baseline",
                  paddingVertical: 11,
                  paddingHorizontal: 4,
                  borderBottomWidth: 1,
                  borderColor: c.border,
                  backgroundColor:
                    pressed || selected?.n === row.n
                      ? c.surface1
                      : "transparent",
                })}
              >
                <Text
                  style={{
                    color: c.foregroundMuted,
                    fontSize: 12,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  #{row.n}
                </Text>
                <Text
                  style={{
                    flex: 1,
                    color: c.foreground,
                    fontSize: 14,
                    lineHeight: 21,
                  }}
                >
                  {row.title}
                </Text>
                {unread.has(row.n) && (
                  <View
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 4,
                      backgroundColor: c.accent,
                      alignSelf: "center",
                      marginRight: 4,
                    }}
                  />
                )}
              </Pressable>
            ))}
          </View>
          <Pages page={page} next={!!rows.data?.length} set={setPage} />
        </>
      )}
    </ScrollView>
  );
  const followRef = useRef(follow);
  useLayoutEffect(() => {
    followRef.current = follow;
  });
  const repoUrl = who.data?.url || "",
    pageUrl = item?.url || repoUrl + "/";
  const links = useMemo(
    () => ({
      target,
      repo: repoUrl,
      page: pageUrl,
      follow: (raw: string) => followRef.current(raw),
    }),
    [repoUrl, pageUrl, target],
  );
  return (
    <ForgeLinks.Provider value={links}>
      <View style={{ flex: 1, minHeight: 0 }}>
        {wide && repoHeader}
        {who.error && <Txt>{String(who.error)}</Txt>}
        <View
          style={{
            flex: 1,
            minHeight: 0,
            flexDirection: wide ? "row" : "column",
            gap: 8,
          }}
        >
          {listVisible && (
            <View
              style={
                wide && selected
                  ? { width: width >= 960 ? 290 : 218 }
                  : { flex: 1 }
              }
            >
              {listView}
            </View>
          )}
          {selected && (
            <View
              ref={replyViewport.panel}
              collapsable={false}
              onLayout={replyViewport.measure}
              key={selected.kind + selected.n}
              style={{ flex: 1, minWidth: 0, minHeight: 0 }}
            >
              {wide && navigation}
              <ScrollView
                ref={detailScroll}
                onTouchStart={(e) => {
                  if (Platform.OS !== "web")
                    touchY.current = e.nativeEvent.pageY;
                }}
                onTouchMove={(e) => {
                  if (Platform.OS === "web") return;
                  const y = e.nativeEvent.pageY;
                  if (touchY.current !== null) intent(touchY.current - y);
                  touchY.current = y;
                }}
                onTouchEnd={() => {
                  touchY.current = null;
                }}
                onScroll={(e) => {
                  offset.current = Math.max(0, e.nativeEvent.contentOffset.y);
                  const input = lastInput.current;
                  readingNav.current?.viewport(
                    offset.current,
                    detailHeight.current,
                    Date.now() - input.at < 250 ? input.direction : 0,
                  );
                  if (!wide) readingNavigation.current?.onScroll();
                }}
                onScrollBeginDrag={() => {
                  restore.current = null;
                  restoreMark.current = null;
                  if (!commentAnchor?.focused) setCommentAnchor(null);
                }}
                onContentSizeChange={(_w, h) => {
                  const y = restore.current;
                  if (
                    !restoreMark.current &&
                    y !== null &&
                    item &&
                    who.data &&
                    detailHeight.current > 0
                  ) {
                    detailScroll.current?.scrollTo({
                      y: Math.min(y, Math.max(0, h - detailHeight.current)),
                      animated: false,
                    });
                    restore.current = null;
                    restoreMark.current = null;
                  }
                }}
                scrollEventThrottle={80}
                onLayout={(e) => {
                  detailHeight.current = e.nativeEvent.layout.height;
                  readingNav.current?.viewport(
                    offset.current,
                    detailHeight.current,
                  );
                  replyViewport.reveal();
                }}
                key={selected.kind + selected.n + view + (commit ?? "")}
                keyboardShouldPersistTaps="handled"
                style={{ flex: 1 }}
                contentContainerStyle={{ gap: 10, padding: 5 }}
              >
                {!wide && navigation}
                {unknownReview === selected.n && (
                  <Button
                    label="审查结果待核对 · 已检查远端后解锁"
                    onPress={() => setUnknownReview(0)}
                  />
                )}
                {detail.isLoading && <Txt muted>读取详情…</Txt>}
                {detail.error && <Txt>{String(detail.error)}</Txt>}
                {item && who.data && (
                  <>
                    <ItemHeading item={item} wide={wide} />
                    <Txt muted>
                      {item.author} {item.branch} {item.labels.join(" · ")}{" "}
                      {item.assignees.map((a) => "@" + a).join(" ")}
                    </Txt>
                    <Row>
                      {item.kind === "pull" && (
                        <Action
                          active={view === "discussion"}
                          label="对话"
                          onPress={() =>
                            openItem(item.n, item.kind, "discussion")
                          }
                        />
                      )}
                      {item.kind === "pull" && (
                        <Action
                          active={view === "commits"}
                          label="提交"
                          onPress={() => openItem(item.n, item.kind, "commits")}
                        />
                      )}
                      {item.kind === "pull" && (
                        <Action
                          active={view === "files"}
                          label="文件变更"
                          onPress={() => openItem(item.n, item.kind, "files")}
                        />
                      )}
                      {writable ? (
                        <ActionMenu
                          icon="Milestone"
                          label="设置里程碑"
                          disabled={busy}
                          caption={
                            "里程碑 · " +
                            (item.milestoneTitle ||
                              (item.milestone
                                ? "#" + item.milestone
                                : "未设置"))
                          }
                          options={() => ({
                            entries: [],
                            content: (close) => {
                              const apply = (id: number) => {
                                close();
                                if (id !== item.milestone)
                                  void change(
                                    { op: "assign", milestone: id },
                                    () => {},
                                  );
                              };
                              return (
                                <PickerPage
                                  queryKey={[...key, "ms"]}
                                  limit={50}
                                  load={(page) =>
                                    milestones({ ...target, page })
                                  }
                                  entry={(m) => ({
                                    id: m.id,
                                    label: m.title,
                                    selected: m.id === item.milestone,
                                  })}
                                  clear={
                                    item.milestone ? () => apply(0) : undefined
                                  }
                                  select={(m) => apply(m.id)}
                                />
                              );
                            },
                          })}
                        />
                      ) : (
                        <Txt muted>
                          里程碑 ·{" "}
                          {item.milestoneTitle ||
                            (item.milestone ? "#" + item.milestone : "未设置")}
                        </Txt>
                      )}
                    </Row>
                    {view === "files" && item.kind === "pull" && (
                      <ActionMenu
                        icon="GitCommit"
                        label="选择对比的提交"
                        caption={
                          commit ? "提交 " + commit.slice(0, 10) : "全部提交"
                        }
                        options={() => ({
                          entries: [],
                          content: (close) => (
                            <PickerPage
                              queryKey={[
                                ...key,
                                "pr-commits",
                                item.n,
                                item.head,
                              ]}
                              load={(page) =>
                                readCommits({ ...target, n: item.n, page })
                              }
                              limit={30}
                              clearLabel="全部提交"
                              clear={
                                commit
                                  ? () => {
                                      close();
                                      openItem(item.n, "pull", "files");
                                    }
                                  : undefined
                              }
                              entry={(row) => ({
                                label:
                                  row.sha.slice(0, 10) + " · " + row.subject,
                                selected: commit === row.sha,
                              })}
                              select={(row) => {
                                close();
                                openItem(
                                  item.n,
                                  "pull",
                                  "files",
                                  undefined,
                                  row.sha,
                                );
                              }}
                            />
                          ),
                        })}
                      />
                    )}
                    {view === "commits" ? (
                      <CommitPage
                        key={item.n + item.head}
                        page={file.page}
                        setPage={(page) => setFile({ path: "", page })}
                        item={item}
                        target={target}
                      />
                    ) : view === "files" ? (
                      <Review
                        key={commit ?? "pr:" + item.head}
                        commit={commit}
                        navigationRef={readingNav}
                        adjustScroll={adjustScroll}
                        recover={recover}
                        viewportInfo={() => ({
                          y: offset.current,
                          height: detailHeight.current,
                        })}
                        checkingHead={!commit && detail.isRefetching}
                        fileSelection={file}
                        setFileSelection={setFile}
                        target={target}
                        item={item}
                        draft={
                          prefs.reviews[reviewKey] || {
                            head: "",
                            notes: [],
                            summary: "",
                            verdict: "COMMENT",
                          }
                        }
                        save={(v) =>
                          save({
                            ...prefs,
                            reviews: { ...prefs.reviews, [reviewKey]: v },
                          })
                        }
                        busy={busy || unknownReview === selected.n}
                        self={who.data.login === item.author}
                        canWrite={
                          !commit && !who.data.archived && item.state === "open"
                        }
                        submit={(cmd, done) => void change(cmd, done)}
                      />
                    ) : (
                      <>
                        <Discussion
                          key={tabId}
                          mergeBox={(scheduled) =>
                            item.kind === "pull" && !commentAnchor?.focused ? (
                              <MergeBox
                                key={item.head}
                                item={item}
                                target={target}
                                methods={who.data.methods ?? []}
                                autoMerge={!!who.data.autoMerge}
                                scheduled={scheduled}
                                canEditTitle={
                                  !who.data.archived &&
                                  (!!writable || who.data.login === item.author)
                                }
                                refresh={() =>
                                  void qc.invalidateQueries({ queryKey: key })
                                }
                                write={!!writable}
                                busy={busy || detail.isRefetching}
                                submit={change}
                              />
                            ) : null
                          }
                          tabId={tabId}
                          showTimeline={(id) =>
                            setCommentAnchor(id ? { id, focused: false } : null)
                          }
                          viewportInfo={() => ({
                            y: offset.current,
                            height: detailHeight.current,
                          })}
                          adjustScroll={adjustScroll}
                          recover={recover}
                          restoring={!!restoreMark.current}
                          anchor={commentAnchor}
                          scrollToComment={(y) =>
                            detailScroll.current?.scrollTo({
                              y: Math.max(0, y - 8),
                              animated: false,
                            })
                          }
                          navigationRef={readingNav}
                          onReplyFocus={replyViewport.focusReply}
                          onReplyBlur={replyViewport.blurReply}
                          target={target}
                          item={item}
                          who={who.data}
                          draft={prefs.drafts[commentKey] || ""}
                          save={(s) =>
                            save({
                              ...prefs,
                              drafts: { ...prefs.drafts, [commentKey]: s },
                            })
                          }
                          onOpen={openItem}
                        />
                      </>
                    )}
                  </>
                )}
              </ScrollView>
              {!wide && !replyViewport.isFocused && (
                <ThreadNavigation
                  navigationRef={readingNavigation}
                  backLabel={backLabel}
                  back={goBack}
                  home={history.length ? goHome : undefined}
                  homeLabel={homeLabel}
                  refresh={refresh}
                  top={() => {
                    if (!commentAnchor?.focused) setCommentAnchor(null);
                    jumpToken.current++;
                    setJumping(false);
                    detailScroll.current?.scrollTo({ y: 0, animated: true });
                  }}
                  bottom={() => void jumpToEnd()}
                  loading={jumping}
                />
              )}
              {replyViewport.inset > 0 && (
                <View style={{ height: replyViewport.inset, flexShrink: 0 }} />
              )}
            </View>
          )}
        </View>
        <Modal
          title="里程碑"
          open={!!form}
          onOpenChange={(v) => {
            if (!v) edit(null);
          }}
        >
          <Modal.Content>
            <Palette.Provider value={c}>
              {form && (
                <View style={{ gap: 8 }}>
                  <Field
                    value={form.title}
                    placeholder="名称"
                    onChangeText={(title) => edit({ ...form, title })}
                  />
                  <Field
                    multiline
                    value={form.description}
                    placeholder="描述"
                    onChangeText={(description) =>
                      edit({ ...form, description })
                    }
                  />
                  <Field
                    value={form.due}
                    placeholder="YYYY-MM-DD"
                    onChangeText={(due) => edit({ ...form, due })}
                  />
                  <Button
                    label={form.state === "open" ? "开放" : "已关闭"}
                    onPress={() =>
                      edit({
                        ...form,
                        state: form.state === "open" ? "closed" : "open",
                      })
                    }
                  />
                  <Row>
                    <Button label="取消" onPress={() => edit(null)} />
                    <Button
                      label="保存"
                      disabled={
                        busy ||
                        !form.title.trim() ||
                        (!!form.due && !/^\d{4}-\d{2}-\d{2}$/.test(form.due))
                      }
                      onPress={() =>
                        void change({ op: "milestone", ...form }, () =>
                          edit(null),
                        )
                      }
                    />
                  </Row>
                </View>
              )}
            </Palette.Provider>
          </Modal.Content>
        </Modal>
      </View>
    </ForgeLinks.Provider>
  );
}
function Pages({
  page,
  next,
  set,
}: {
  page: number;
  next: boolean;
  set: (n: number) => void;
}) {
  return (
    <Row>
      {page > 1 && <Button label="上一页" onPress={() => set(page - 1)} />}{" "}
      {next && <Button label="下一页" onPress={() => set(page + 1)} />}
    </Row>
  );
}
