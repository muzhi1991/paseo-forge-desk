import { MenuHost } from "./menu";
import { Action, uncertainWrite } from "./ui";
import React, { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import {
  ScrollView,
  Markdown,
  useToast,
  Modal,
} from "@getpaseo/plugin/client/ui";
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
} from "./ui";
import { Review } from "./review";
import { Discussion } from "./discussion";
const persisted = z.object({
  selectionScope: z.string().optional(),
  connection: z.string(),
  repo: z.string(),
  nav: z
    .record(
      z.string(),
      z.object({
        mode: z.enum(["issue", "pull", "milestone"]),
        state: z.enum(["open", "closed"]),
        search: z.string(),
        page: z.number(),
        msPage: z.number(),
        filter: z.number(),
        selected: z
          .object({ n: z.number(), kind: z.enum(["issue", "pull"]) })
          .nullable(),
        view: z.enum(["discussion", "files"]),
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
    [choose, setChoose] = useState(false),
    [prefs, save] = useTabState<Prefs>(props.tab, persisted, empty);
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
      queryKey: ["forge-desk-targets", props.workspaceId, props.revision],
      queryFn: () => read({ workspaceId: props.workspaceId }),
    });
  const selected =
    (prefs.selectionScope ===
      JSON.stringify([
        props.workspaceId,
        q.data?.preferred?.connection,
        q.data?.preferred?.repo,
      ]) &&
      q.data?.choices.find(
        (x) => x.connection === prefs.connection && x.repo === prefs.repo,
      )) ||
    q.data?.preferred;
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
        {(width >= 700 || !selected) && (
          <Row>
            <Action
              icon="GitFork"
              label={
                selected
                  ? selected.connection + " / " + selected.repo
                  : "选择仓库"
              }
              onPress={() => setChoose(!choose)}
            />
            {q.error && (
              <Button label="重试连接" onPress={() => void q.refetch()} />
            )}
          </Row>
        )}
        {q.error && <Txt>{String(q.error)}</Txt>}
        {q.isLoading && <Txt muted>读取连接…</Txt>}
        {(choose || !selected) && q.data && (
          <View>
            {q.data.choices.length === 0 && (
              <Txt>
                未找到匹配的 Git remote。请检查工作区 remote 和 daemon
                的实例连接。
              </Txt>
            )}
            <Button
              label="重新检测 Git remote"
              onPress={() => {
                save({
                  ...prefs,
                  selectionScope: "",
                  repo: "",
                  connection: "",
                });
                void q.refetch();
              }}
            />
            {q.data.choices.map((x) => (
              <Button
                key={x.connection + "/" + x.repo}
                label={x.connection + " · " + x.repo}
                onPress={() => {
                  save({
                    ...prefs,
                    repo: x.repo,
                    connection: x.connection,
                    selectionScope: JSON.stringify([
                      props.workspaceId,
                      q.data?.preferred?.connection,
                      q.data?.preferred?.repo,
                    ]),
                  });
                  setChoose(false);
                }}
              />
            ))}
          </View>
        )}
        {selected && (
          <MenuHost
            key={[props.workspaceId, selected.connection, selected.repo].join(
              "/",
            )}
          >
            <Desk
              key={[props.workspaceId, selected.connection, selected.repo].join(
                "/",
              )}
              target={{
                workspaceId: props.workspaceId,
                connection: selected.connection,
                repo: selected.repo,
              }}
              onRepository={() => setChoose((v) => !v)}
              wide={width >= 700}
              width={width}
              prefs={prefs}
              save={save}
            />
          </MenuHost>
        )}
      </View>
    </Palette.Provider>
  );
}
type Prefs = z.infer<typeof persisted>;
function Desk({
  onRepository,
  target,
  wide,
  width,
  prefs,
  save,
}: {
  onRepository: () => void;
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
  const [mode, setMode] = useState<"issue" | "pull" | "milestone">(
      nav?.mode || "issue",
    ),
    [state, setState] = useState<"open" | "closed">(nav?.state || "open"),
    [search, setSearch] = useState(nav?.search || ""),
    [page, setPage] = useState(nav?.page || 1),
    [msPage, setMsPage] = useState(nav?.msPage || 1),
    [filter, setFilter] = useState(nav?.filter || 0),
    [selected, select] = useState<{ n: number; kind: api.Item["kind"] } | null>(
      nav?.selected || null,
    ),
    [view, setView] = useState<"discussion" | "files">(
      nav?.view || "discussion",
    ),
    [assign, setAssign] = useState(false),
    [hideList, setHideList] = useState(false);
  const [form, edit] = useState<api.Milestone | null>(null),
    [unknownReview, setUnknownReview] = useState(0),
    [busy, setBusy] = useState(false),
    lock = useRef(false);
  useEffect(() => {
    const next = { mode, state, search, page, msPage, filter, selected, view };
    if (JSON.stringify(nav) !== JSON.stringify(next))
      save({ ...prefs, nav: { ...prefs.nav, [navKey]: next } });
  }, [mode, state, search, page, msPage, filter, selected, view]);
  const ident = useRpc(api.identity),
    list = useRpc(api.list),
    get = useRpc(api.detail),
    milestones = useRpc(api.milestones),
    write = useRpc(api.mutate),
    q = useDebounce(search);
  const who = useQuery({
      queryKey: [...key, "me"],
      queryFn: () => ident(target),
    }),
    openLink = useLink(who.data?.url || "");
  const rows = useQuery({
    queryKey: [...key, "list", mode, state, q, page, filter],
    enabled: mode !== "milestone",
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
    queryKey: [...key, "ms", msPage],
    enabled: mode === "milestone" || assign,
    queryFn: () => milestones({ ...target, page: msPage }),
  });
  const detail = useQuery({
      queryKey: [...key, "detail", selected],
      enabled: !!selected,
      queryFn: () => get({ ...target, ...selected! }),
    }),
    item = detail.data;
  const prefix = JSON.stringify([
    ...key,
    who.data?.login,
    selected?.kind,
    selected?.n,
  ]);
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  function choose(n: number, kind: api.Item["kind"]) {
    select({ n, kind });
    setView("discussion");
    setAssign(false);
  }
  async function change(command: api.Command, success: () => void) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await write({
        ...target,
        n: selected?.n || 1,
        kind: selected?.kind || "issue",
        command,
      });
      success();
    } catch (e) {
      toast.error(String(e));
      if (command.op === "review" && uncertainWrite(e))
        setUnknownReview(selected!.n);
    } finally {
      lock.current = false;
      setBusy(false);
      void refresh();
    }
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
  const repoControl = (
    <Action label={target.repo} icon="GitFork" onPress={onRepository} />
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
        label="返回列表"
        icon="ChevronLeft"
        iconOnly={!wide}
        onPress={() => {
          select(null);
          setHideList(false);
        }}
      />
      {!wide && (
        <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}>
          {repoControl}
        </View>
      )}
      {wide && (
        <Action
          label={hideList ? "显示列表" : "收起列表"}
          onPress={() => setHideList(!hideList)}
        />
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
          onPress={() => void openLink(item.url)}
        />
      )}
    </View>
  );
  const listView = (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1 }}
      contentContainerStyle={{ gap: 8, padding: 5 }}
    >
      {!wide && (
        <Row>
          {repoControl}
          <Txt muted size={12}>
            {who.data?.login}
          </Txt>
        </Row>
      )}
      <Row>
        {(["issue", "pull", "milestone"] as const).map((m, i) => (
          <Button
            key={m}
            label={["议题", "PR", "里程碑"][i]}
            active={mode === m}
            onPress={() => {
              setMode(m);
              setPage(1);
              setFilter(0);
              select(null);
            }}
          />
        ))}
        <Button label="刷新" onPress={() => void refresh()} />
      </Row>
      {mode === "milestone" ? (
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
              <Markdown>{m.description}</Markdown>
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
          <Field
            placeholder="按标题查找任务"
            value={search}
            onChangeText={(s) => {
              setSearch(s);
              setPage(1);
            }}
          />
          <Row>
            {(["open", "closed"] as const).map((s) => (
              <Button
                key={s}
                label={s === "open" ? "开放" : "已关闭"}
                active={state === s}
                onPress={() => {
                  setState(s);
                  setPage(1);
                }}
              />
            ))}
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
          {rows.isFetching && <Txt muted>加载中…</Txt>}
          {rows.error && <Txt>{String(rows.error)}</Txt>}
          {rows.data?.length === 0 && <Txt muted>没有符合条件的条目</Txt>}
          {rows.data?.map((row) => (
            <Button
              key={row.n}
              active={selected?.n === row.n}
              label={"#" + row.n + "  " + row.title}
              onPress={() => choose(row.n, row.kind)}
            />
          ))}
          <Pages page={page} next={!!rows.data?.length} set={setPage} />
        </>
      )}
    </ScrollView>
  );
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      {wide && who.data && (
        <Txt muted>
          {who.data.login}
          {who.data.archived ? " · 已归档" : ""}
        </Txt>
      )}
      {who.error && <Txt>{String(who.error)}</Txt>}
      <View
        style={{
          flex: 1,
          minHeight: 0,
          flexDirection: wide ? "row" : "column",
          gap: 8,
        }}
      >
        {
          <View
            style={
              selected && (!wide || hideList)
                ? { display: "none" }
                : wide && selected
                  ? { width: width >= 960 ? 290 : 218 }
                  : { flex: 1 }
            }
          >
            {listView}
          </View>
        }
        {selected && (
          <View
            key={selected.kind + selected.n}
            style={{ flex: 1, minWidth: 0, minHeight: 0 }}
          >
            {wide && navigation}
            <ScrollView
              key={selected.kind + selected.n}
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
              {detail.isFetching && <Txt muted>读取详情…</Txt>}
              {detail.error && <Txt>{String(detail.error)}</Txt>}
              {item && who.data && (
                <>
                  <Txt bold size={wide ? 20 : 17}>
                    {item.title} #{item.n}
                  </Txt>
                  <Txt muted>
                    {
                      { open: "开放", closed: "已关闭", merged: "已合并" }[
                        item.state
                      ]
                    }{" "}
                    · {item.author} {item.branch} {item.labels.join(" · ")}{" "}
                    {item.assignees.map((a) => "@" + a).join(" ")}
                  </Txt>
                  <Row>
                    {item.kind === "pull" && (
                      <Action
                        active={view === "discussion"}
                        label="讨论"
                        onPress={() => setView("discussion")}
                      />
                    )}
                    {item.kind === "pull" && (
                      <Action
                        active={view === "files"}
                        label="文件变更"
                        onPress={() => setView("files")}
                      />
                    )}
                    {!writable && item.milestone > 0 && (
                      <Txt muted>里程碑 #{item.milestone}</Txt>
                    )}
                    {writable && (
                      <Action
                        icon="Milestone"
                        label={
                          item.milestone
                            ? "里程碑 #" + item.milestone
                            : "设置里程碑"
                        }
                        onPress={() => setAssign(!assign)}
                      />
                    )}
                  </Row>
                  {assign && (
                    <View>
                      <Button
                        label="移除里程碑"
                        onPress={() =>
                          void change({ op: "assign", milestone: 0 }, () =>
                            setAssign(false),
                          )
                        }
                      />
                      {ms.data?.map((m) => (
                        <Button
                          key={m.id}
                          label={m.title}
                          onPress={() =>
                            void change({ op: "assign", milestone: m.id }, () =>
                              setAssign(false),
                            )
                          }
                        />
                      ))}
                      <Pages
                        page={msPage}
                        next={!!ms.data?.length}
                        set={setMsPage}
                      />
                    </View>
                  )}
                  {view === "files" ? (
                    <Review
                      target={target}
                      item={item}
                      draft={
                        prefs.reviews[prefix] || {
                          head: "",
                          notes: [],
                          summary: "",
                          verdict: "COMMENT",
                        }
                      }
                      save={(v) =>
                        save({
                          ...prefs,
                          reviews: { ...prefs.reviews, [prefix]: v },
                        })
                      }
                      busy={busy || unknownReview === selected.n}
                      self={who.data.login === item.author}
                      canWrite={!who.data.archived && item.state === "open"}
                      submit={(cmd, done) => void change(cmd, done)}
                    />
                  ) : (
                    <>
                      <Markdown>{item.body}</Markdown>
                      <Discussion
                        target={target}
                        item={item}
                        who={who.data}
                        draft={prefs.drafts[prefix] || ""}
                        save={(s) =>
                          save({
                            ...prefs,
                            drafts: { ...prefs.drafts, [prefix]: s },
                          })
                        }
                        onOpen={choose}
                      />
                    </>
                  )}
                </>
              )}
            </ScrollView>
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
                onChangeText={(description) => edit({ ...form, description })}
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
                    void change({ op: "milestone", ...form }, () => edit(null))
                  }
                />
              </Row>
            </View>
          )}
        </Modal.Content>
      </Modal>
    </View>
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
