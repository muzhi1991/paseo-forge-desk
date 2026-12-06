import { Suggestions, type Candidate } from "./suggestions";
import { ForgeMarkdown } from "./markdown";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Platform, View, ScrollView } from "react-native";
import { TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as api from "../shared/contracts";
import {
  Button,
  Action,
  Field,
  Row,
  Txt,
  useColors,
  useDebounce,
  cacheKey,
  readCache,
} from "./ui";
import { bindFiles, pickFiles, type Attachment } from "./attachment";
const tools = [
  ["粗体", "**", "**"],
  ["斜体", "*", "*"],
  ["标题", "### ", ""],
  ["引用", "> ", ""],
  ["代码", "`", "`"],
  ["链接", "[", "](https://)"],
  ["列表", "- ", ""],
  ["任务", "- [ ] ", ""],
  ["表格", "\n| A | B |\n|---|---|\n| ", " | |\n"],
  ["公式", "$", "$"],
];
export function Editor({
  allowAttachments = true,
  imagesOnly = false,
  target,
  value,
  set,
  editing,
  busy,
  onCancel,
  onSend,
  onState,
  stateLabel,
  files,
  setFiles,
  focusRequest,
  onFocus,
  onBlur,
}: {
  allowAttachments?: boolean;
  imagesOnly?: boolean;
  target: api.Target;
  value: string;
  set: (s: string) => void;
  editing?: boolean;
  busy: boolean;
  onCancel?: () => void;
  onSend: () => void;
  onState?: () => void;
  stateLabel?: string;
  files: Attachment[];
  setFiles: React.Dispatch<React.SetStateAction<Attachment[]>>;
  focusRequest?: { value: string };
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const c = useColors(),
    toast = useToast(),
    [focused, setFocused] = useState(false),
    [preview, mode] = useState(false),
    [sel, select] = useState({ start: value.length, end: value.length }),
    [requested, requestSelection] = useState<
      { start: number; end: number } | undefined
    >(),
    [path, pathSet] = useState(""),
    [pathOpen, pathShow] = useState(false),
    [hidden, hide] = useState(false),
    [choice, choose] = useState(0);
  const input = useRef<React.ElementRef<typeof TextInput>>(null),
    search = useRpc(api.suggest);
  const anchor = useRef<View>(null),
    qc = useQueryClient();
  const before = value.slice(0, sel.start),
    match =
      focused && sel.start === sel.end && !hidden && !preview
        ? before.match(/(?:^|[\s（(])([@#])([^\s@#]*)$/u)
        : null;
  const term = useDebounce(match?.[2] || ""),
    type = match?.[1] as "@" | "#" | undefined;
  const opts = useQuery({
    ...readCache,
    queryKey: [...cacheKey(target), "suggest", type, term],
    enabled: !!type && !preview && term === match?.[2],
    queryFn: () => search({ ...target, type: type!, q: term }),
  });
  const needle = match?.[2] ?? "";
  let candidates: Candidate[] = term === needle && opts.data ? opts.data : [];
  if (type && !(term === needle && opts.data)) {
    for (const prefix of [term, ""]) {
      if (!needle.startsWith(prefix)) continue;
      const cached = qc.getQueryData<Candidate[]>([
        ...cacheKey(target),
        "suggest",
        type,
        prefix,
      ]);
      if (cached) {
        candidates = cached.filter((r) =>
          (r.insert + " " + r.label)
            .toLowerCase()
            .includes(needle.toLowerCase()),
        );
        break;
      }
    }
  }
  const add = (f: Attachment) => {
    if (imagesOnly && !/\.(png|jpe?g|gif|webp)$/i.test(f.name)) {
      toast.error("请选择 PNG、JPEG、GIF 或 WebP 图片。");
      return;
    }
    setFiles((v) => [...v, f]);
  };
  useEffect(() => {
    if (allowAttachments && Platform.OS === "web" && !preview)
      return bindFiles(input.current, add, (s) => toast.error(s));
  }, [allowAttachments, imagesOnly, preview, setFiles]);
  const handled = useRef<typeof focusRequest>(undefined);
  useLayoutEffect(() => {
    if (
      !focusRequest ||
      handled.current === focusRequest ||
      value !== focusRequest.value
    )
      return;
    if (preview) {
      mode(false);
      return;
    }
    if (!input.current) return;
    handled.current = focusRequest;
    move({ start: value.length, end: value.length });
    onFocus?.();
    input.current.focus();
  }, [focusRequest, value, preview, onFocus]);
  function move(s: { start: number; end: number }) {
    select(s);
    requestSelection(s);
  }
  function insert(
    left: string,
    right: string,
    start = sel.start,
    end = sel.end,
  ) {
    const text = value.slice(start, end);
    set(value.slice(0, start) + left + text + right + value.slice(end));
    move({
      start: start + left.length,
      end: start + left.length + text.length,
    });
    input.current?.focus();
  }
  function accept(index: number) {
    const hit = candidates[index];
    if (!match || !hit) return;
    const start = sel.start - match[2].length - 1;
    set(value.slice(0, start) + hit.insert + " " + value.slice(sel.end));
    const pos = start + hit.insert.length + 1;
    move({ start: pos, end: pos });
    hide(true);
    input.current?.focus();
  }
  return (
    <View
      style={{
        gap: 3,
        borderWidth: 1,
        borderRadius: 6,
        borderColor: c.border,
        padding: 6,
        backgroundColor: c.surface0,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          borderBottomWidth: 1,
          borderColor: c.border,
        }}
      >
        {(["撰写", "预览"] as const).map((label, i) => (
          <View
            key={label}
            style={{
              borderBottomWidth: 2,
              borderColor: preview === !!i ? c.accent : "transparent",
            }}
          >
            <Action
              label={label}
              active={preview === !!i}
              onPress={() => mode(!!i)}
            />
          </View>
        ))}
      </View>
      {preview ? (
        <View style={{ minHeight: 94, padding: 8 }}>
          <ForgeMarkdown>{value || "尚无内容"}</ForgeMarkdown>
        </View>
      ) : (
        <>
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="always"
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ alignItems: "center" }}
          >
            {tools.map(([label, l, r], i) => (
              <Action
                key={label}
                label={label}
                icon={
                  [
                    "Bold",
                    "Italic",
                    "Heading",
                    "Quote",
                    "Code",
                    "Link",
                    "List",
                    "ListChecks",
                    "Table",
                    "Sigma",
                  ][i]
                }
                iconOnly
                onPress={() => insert(l, r)}
              />
            ))}
          </ScrollView>
          <View ref={anchor} collapsable={false}>
            <Field
              ref={input}
              onFocus={() => {
                setFocused(true);
                onFocus?.();
              }}
              onBlur={() => {
                setFocused(false);
                onBlur?.();
              }}
              multiline
              editable={!busy}
              value={value}
              selection={
                requested
                  ? {
                      start: Math.min(value.length, requested.start),
                      end: Math.min(value.length, requested.end),
                    }
                  : undefined
              }
              onSelectionChange={(e) => {
                select(e.nativeEvent.selection);
                requestSelection(undefined);
              }}
              onChangeText={(s) => {
                // Paste and mobile IMEs can send the text before the selection event.
                const field = input.current as unknown as {
                  selectionStart?: number;
                  selectionEnd?: number;
                } | null;
                if (
                  Platform.OS === "web" &&
                  typeof field?.selectionStart === "number"
                ) {
                  select({
                    start: field.selectionStart,
                    end: field.selectionEnd ?? field.selectionStart,
                  });
                }
                set(s);
                hide(false);
                choose(0);
              }}
              onKeyPress={(e) => {
                const key = e.nativeEvent.key;
                if (key === "Escape" && type) {
                  hide(true);
                  return;
                }
                if (
                  !candidates.length ||
                  (e.nativeEvent as { isComposing?: boolean }).isComposing
                )
                  return;

                if (key === "ArrowDown" || key === "ArrowUp") {
                  e.preventDefault();
                  choose(
                    (v) =>
                      (v + (key === "ArrowDown" ? 1 : candidates.length - 1)) %
                      candidates.length,
                  );
                }
                if (key === "Tab" || key === "Enter") {
                  e.preventDefault();
                  accept(choice % candidates.length);
                }
              }}
              placeholder="写评论，@ 提及账号，# 引用任务"
              style={{
                minHeight: 100,
                maxHeight: 180,
                textAlignVertical: "top",
                borderWidth: 0,
              }}
            />
          </View>
          {type && (
            <Suggestions
              anchor={anchor}
              type={type}
              term={needle}
              rows={candidates}
              choice={choice % Math.max(1, candidates.length)}
              accept={accept}
              status={
                term !== needle || opts.isFetching
                  ? "正在搜索…"
                  : opts.error
                    ? "搜索失败"
                    : type === "@"
                      ? "没有匹配的账号"
                      : "没有匹配的议题或 PR"
              }
            />
          )}
        </>
      )}
      {pathOpen && (
        <>
          <Field
            placeholder="相对于当前工作区的文件路径"
            value={path}
            onChangeText={pathSet}
          />
          <Button
            label="加入附件"
            disabled={!path.trim()}
            onPress={() => {
              add({ name: path.trim() });
              pathSet("");
              pathShow(false);
            }}
          />
        </>
      )}
      {imagesOnly && files.length > 0 && (
        <Txt muted size={12}>
          图片将随评论保存到此仓库的 forge-desk-attachments 分支。
        </Txt>
      )}
      {files.map((f, i) => (
        <Row key={i}>
          <Txt>{f.name}</Txt>
          <Button
            label="移除"
            disabled={busy}
            onPress={() => setFiles((v) => v.filter((_, j) => i !== j))}
          />
        </Row>
      ))}
      <View
        style={{
          flexDirection: "row",
          justifyContent: "flex-end",
          flexWrap: "wrap",
          gap: 6,
        }}
      >
        {allowAttachments && (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              marginRight: "auto",
            }}
          >
            {Platform.OS === "web" && (
              <Action
                label="选择设备照片"
                icon="Image"
                iconOnly
                disabled={busy}
                onPress={() =>
                  pickFiles(
                    input.current,
                    add,
                    (s) => toast.error(s),
                    "image/*",
                  )
                }
              />
            )}
            {(!imagesOnly || Platform.OS !== "web") && (
              <Action
                label="添加附件"
                icon="Paperclip"
                iconOnly
                disabled={busy}
                onPress={() => {
                  if (
                    Platform.OS !== "web" ||
                    !pickFiles(
                      input.current,
                      add,
                      (s) => toast.error(s),
                      imagesOnly ? "image/*" : undefined,
                    )
                  )
                    pathShow(!pathOpen);
                }}
              />
            )}
            {Platform.OS === "web" && (
              <Action
                label="工作区文件"
                icon="FolderOpen"
                iconOnly
                disabled={busy}
                onPress={() => pathShow(!pathOpen)}
              />
            )}
          </View>
        )}
        {onCancel && <Action label="取消" disabled={busy} onPress={onCancel} />}
        {onState && (
          <Action
            label={(value.trim() || files.length ? "评论并" : "") + stateLabel}
            disabled={busy}
            onPress={onState}
          />
        )}
        <Action
          primary
          label={editing ? "保存修改" : "发表评论"}
          active
          disabled={busy || (!value.trim() && (editing || !files.length))}
          onPress={onSend}
        />
      </View>
    </View>
  );
}
