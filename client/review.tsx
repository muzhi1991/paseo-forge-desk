import { ForgeMarkdown } from "./markdown";
import React, { useState } from "react";
import { View, Text } from "react-native";
import { ScrollView, Modal } from "@getpaseo/plugin/client/ui";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import * as api from "../shared/contracts";
import { Button, Field, Row, Txt, useColors, cacheKey, readCache } from "./ui";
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
      <Txt muted>提交 {item.head.slice(0, 10)}</Txt>
      {files.error && <Txt>{String(files.error)}</Txt>}
      <Row>
        {files.data?.map((f) => (
          <Button
            key={f.path}
            label={f.path + "  +" + f.added + " −" + f.deleted}
            active={f === file}
            onPress={() => setFileSelection({ page, path: f.path })}
          />
        ))}
      </Row>
      <Row>
        {page > 1 && (
          <Button
            label="上一页文件"
            onPress={() => setFileSelection({ page: page - 1, path: "" })}
          />
        )}{" "}
        {!!files.data?.length && (
          <Button
            label="下一页文件"
            onPress={() => setFileSelection({ page: page + 1, path: "" })}
          />
        )}
      </Row>
      {diff.error && <Txt>{String(diff.error)}</Txt>}
      {diff.isLoading && <Txt muted>读取差异…</Txt>}
      {diff.data?.truncated && (
        <Txt muted>文件已截断或无法可靠定位，可在原网页查看。</Txt>
      )}
      {diff.data && (
        <ScrollView horizontal>
          <View>
            {coordinates(diff.data.patch).map((v, i) => (
              <View
                key={i}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  backgroundColor: v.text.startsWith("+")
                    ? c.statusSuccess + "1a"
                    : v.text.startsWith("-")
                      ? c.statusDanger + "1a"
                      : c.surface0,
                }}
              >
                <Text
                  selectable
                  style={{
                    fontFamily: "monospace",
                    fontSize: 12,
                    color: c.foregroundMuted,
                    width: 65,
                  }}
                >
                  {v.old || " "} {v.line || " "}
                </Text>
                {canWrite &&
                (!stale || relocate >= 0) &&
                !diff.data.truncated &&
                (v.line || v.old) ? (
                  <Button
                    label="+"
                    onPress={() =>
                      setEdit({
                        index: relocate,
                        note: {
                          path: file!.path,
                          old: v.line ? 0 : v.old,
                          line: v.line,
                          body: relocate >= 0 ? draft.notes[relocate].body : "",
                          revision: item.head,
                        },
                      })
                    }
                  />
                ) : null}
                <Text
                  selectable
                  style={{
                    fontFamily: "monospace",
                    fontSize: 13,
                    color: c.foreground,
                  }}
                >
                  {v.text}
                </Text>
              </View>
            ))}
          </View>
        </ScrollView>
      )}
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
        </Modal.Content>
      </Modal>
      <Modal title="提交审查" open={form} onOpenChange={formSet}>
        <Modal.Content>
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
        </Modal.Content>
      </Modal>
    </View>
  );
}
