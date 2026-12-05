import { ForgeMarkdown } from "./markdown";
import React, { useMemo, useState } from "react";
import { View, Text, Pressable, Platform, StyleSheet } from "react-native";
import { ScrollView, Modal } from "@getpaseo/plugin/client/ui";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import * as api from "../shared/contracts";
import { ActionMenu, PickerPage } from "./menu";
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
export function coordinates(patch: string) {
  let old = 0,
    line = 0,
    inHunk = false;
  return patch.split("\n").map((text) => {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (h) {
      old = +h[1];
      line = +h[2];
      inHunk = true;
      return { text, old: 0, line: 0 };
    }
    if (!inHunk || !["+", "-", " "].includes(text[0]))
      return { text, old: 0, line: 0 };
    return {
      text,
      old: text[0] === "+" ? 0 : old++,
      line: text[0] === "-" ? 0 : line++,
    };
  });
}
function Patch({
  patch,
  comment,
  wrap,
}: {
  patch: string;
  wrap: boolean;
  comment?: (old: number, line: number) => void;
}) {
  const c = useColors(),
    lines = useMemo(() => coordinates(patch), [patch]),
    [count, show] = useState(160);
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
              {(v.old || v.line ? v.text.slice(1) : v.text).replace(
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
          onPress={() => show(count + 160)}
        />
      )}
    </>
  );
}
export function Review({
  target,
  item,
  draft,
  save,
  busy,
  canWrite,
  self,
  submit,
  fileSelection: { page, path },
  setFileSelection,
  checkingHead,
}: {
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
    getDiff = useRpc(api.diff),
    [wrap, setWrap] = useState(true),
    [relocate, setRelocate] = useState(-1),
    [form, formSet] = useState(false),
    [edit, setEdit] = useState<{ note: api.Note; index: number } | null>(null);
  const key = [...cacheKey(target), item.n, item.head],
    files = useQuery({
      ...readCache,
      queryKey: [...key, "files", page],
      queryFn: () => getFiles({ ...target, n: item.n, page }),
    }),
    file = files.data?.find((f) => f.path === path) || files.data?.[0];
  const diff = useQuery({
    ...readCache,
    gcTime: 60_000,
    queryKey: [...key, "diff", file?.path],
    enabled: !!file && !checkingHead,
    queryFn: () =>
      getDiff({
        ...target,
        n: item.n,
        path: file!.path,
        previous: file!.previous,
        head: item.head,
      }),
  });
  const stale = !!draft.head && draft.head !== item.head,
    reset = () =>
      save({ head: item.head, notes: [], summary: "", verdict: "COMMENT" });
  return (
    <View style={{ gap: 8 }}>
      <View
        style={{
          borderWidth: 1,
          borderColor: c.border,
          borderRadius: 6,
          overflow: "hidden",
          minWidth: 0,
        }}
      >
        <View
          style={{
            backgroundColor: c.surface1,
            borderBottomWidth: 1,
            borderColor: c.border,
          }}
        >
          <ActionMenu
            label="选择变更文件"
            icon="FileCode"
            caption={file?.path || "选择变更文件"}
            options={() => ({
              entries: [],
              content: (close) => (
                <PickerPage
                  initialPage={page}
                  queryKey={[...key, "files"]}
                  limit={30}
                  load={(page) => getFiles({ ...target, n: item.n, page })}
                  entry={(f) => ({
                    label: f.path,
                    selected: f.path === file?.path,
                  })}
                  select={(f, page) => {
                    close();
                    setFileSelection({ page, path: f.path });
                  }}
                />
              ),
            })}
          />
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingHorizontal: 9,
              flexWrap: "wrap",
            }}
          >
            {file && (
              <>
                <Text style={{ color: c.statusSuccess, fontSize: 12 }}>
                  +{file.added}
                </Text>
                <Text style={{ color: c.statusDanger, fontSize: 12 }}>
                  −{file.deleted}
                </Text>
              </>
            )}
            <Txt muted size={11}>
              提交 {item.head.slice(0, 10)}
            </Txt>
            <View style={{ flex: 1 }} />
            <Action
              label="自动换行"
              active={wrap}
              onPress={() => setWrap(!wrap)}
            />
          </View>
          {file?.previous && file.previous !== file.path && (
            <Txt muted size={12}>
              原路径 {file.previous}
            </Txt>
          )}
        </View>
        {files.error && <Txt>{String(files.error)}</Txt>}
        {files.isLoading && <Txt muted>读取文件…</Txt>}
        {files.data?.length === 0 && <Txt muted>本页没有变更文件</Txt>}
        {diff.error && <Txt>{String(diff.error)}</Txt>}
        {diff.isLoading && <Txt muted>读取差异…</Txt>}
        {diff.data?.truncated && (
          <Txt muted>差异已截断或无法定位文本行，可在原网页查看。</Txt>
        )}
        {diff.data && (
          <>
            {canWrite && !diff.data.truncated && (!stale || relocate >= 0) && (
              <View style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
                <Txt muted size={11}>
                  旧行 / 新行 · 点行号添加行评
                </Txt>
              </View>
            )}
            <Patch
              key={JSON.stringify([file?.path, item.head])}
              patch={diff.data.patch}
              wrap={wrap}
              comment={
                canWrite && (!stale || relocate >= 0) && !diff.data.truncated
                  ? (old, line) =>
                      setEdit({
                        index: relocate,
                        note: {
                          path: file!.path,
                          old,
                          line,
                          body: relocate >= 0 ? draft.notes[relocate].body : "",
                          revision: item.head,
                        },
                      })
                  : undefined
              }
            />
          </>
        )}
      </View>
      {stale && <Txt>PR 已更新。请核对原草稿并按新差异重新定位。</Txt>}
      {draft.notes.map((n, i) => (
        <View key={i}>
          <Txt muted>
            {n.path} · {n.line ? "新行 " + n.line : "旧行 " + n.old}
          </Txt>
          <ForgeMarkdown>{n.body}</ForgeMarkdown>
          {stale && n.revision !== item.head && (
            <Button
              label={relocate === i ? "请选择目标文件和行" : "重新定位此行评"}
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
                save({ ...draft, notes: draft.notes.filter((_, j) => i !== j) })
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
    </View>
  );
}
