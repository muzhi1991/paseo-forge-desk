import React, { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsInput, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { Action, Palette, useColors } from "./ui";
import {
  listConnections,
  verifyConnection,
  deleteConnection,
  type ConnectionSummary,
} from "../shared/connectionSettings";

export function ConnectionSettings({ theme }: PluginSurfaceProps) {
  return (
    <Palette.Provider value={theme.colors}>
      <Servers />
    </Palette.Provider>
  );
}
type Page =
  | { kind: "initial" }
  | { kind: "list" }
  | { kind: "form"; current?: ConnectionSummary }
  | { kind: "delete"; current: ConnectionSummary };
function Servers() {
  const c = useColors();
  const list = useRpc(listConnections);
  const remove = useRpc(deleteConnection);
  const [rows, setRows] = useState<ConnectionSummary[]>();
  const [page, navigate] = useState<Page>({ kind: "initial" });
  const [error, fail] = useState("");
  const [notice, report] = useState("");
  const [attempt, retry] = useState(0);
  const [busy, working] = useState(false);
  const [width, resize] = useState(0);
  const wide = width >= 580;
  function go(next: Page) {
    fail("");
    report("");
    navigate(next);
  }
  function back() {
    go({ kind: "list" });
  }
  useEffect(() => {
    let active = true;
    list({})
      .then((result) => {
        if (!active) return;
        setRows(result);
        navigate((previous) =>
          previous.kind === "initial"
            ? { kind: result.length ? "list" : "form" }
            : previous,
        );
      })
      .catch((e) => {
        if (active) fail(String(e));
      });
    return () => {
      active = false;
    };
  }, [list, attempt]);
  async function confirmDelete(current: ConnectionSummary) {
    working(true);
    fail("");
    try {
      await remove(current);
      setRows((old) => old?.filter((r) => r.id !== current.id));
      back();
      report("已删除连接 " + current.id);
    } catch (e) {
      fail(String(e));
    } finally {
      working(false);
    }
  }
  if (page.kind === "form")
    return (
      <ConnectionForm
        current={page.current}
        back={back}
        saved={(record, login) => {
          setRows((old) =>
            old?.some((r) => r.id === record.id)
              ? old.map((r) => (r.id === record.id ? record : r))
              : [...(old ?? []), record],
          );
          back();
          report("已保存 " + record.id + " · " + login);
        }}
      />
    );
  if (page.kind === "delete")
    return (
      <View style={{ gap: 12 }}>
        <PageTitle title="删除服务器连接" back={back} disabled={busy} />
        <Text selectable style={{ color: c.foreground, fontWeight: "600" }}>
          {page.current.id} · {page.current.url}
        </Text>
        <Text style={{ color: c.foregroundMuted }}>
          将移除本机保存的连接及其工作区绑定。远端仓库会保留。
        </Text>
        {!!error && <Text style={{ color: c.statusDanger }}>{error}</Text>}
        <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
          <Action label="取消" onPress={back} disabled={busy} />
          <Action
            label="确认删除"
            primary
            onPress={() => void confirmDelete(page.current)}
            disabled={busy}
          />
        </View>
      </View>
    );
  return (
    <View
      onLayout={(e) => resize(e.nativeEvent.layout.width)}
      style={{ gap: 10 }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ fontSize: 18, fontWeight: "600", color: c.foreground }}
        >
          远端服务器
        </Text>
        <Action
          label="添加服务器"
          icon="Plus"
          primary
          disabled={!rows}
          onPress={() => go({ kind: "form" })}
        />
      </View>
      <View
        style={{
          borderRadius: 8,
          borderWidth: 1,
          borderColor: c.border,
          overflow: "hidden",
        }}
      >
        {!!rows?.length && wide && (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: c.surface1,
              paddingHorizontal: 12,
              paddingVertical: 7,
              gap: 8,
            }}
          >
            {["服务器", "类型", "实例 URL", "操作"].map((label, i) => (
              <Text
                key={label}
                style={[
                  { fontSize: 12, color: c.foregroundMuted },
                  i === 0
                    ? { flex: 1 }
                    : i === 1
                      ? { width: 64 }
                      : i === 2
                        ? { flex: 2 }
                        : { width: 142, textAlign: "right" },
                ]}
              >
                {label}
              </Text>
            ))}
          </View>
        )}
        {rows?.map((r, i) => (
          <ServerRow
            key={JSON.stringify([r.id, r.kind, r.url])}
            r={r}
            wide={wide}
            divider={wide || i > 0}
            edit={() => go({ kind: "form", current: r })}
            remove={() => go({ kind: "delete", current: r })}
          />
        ))}
        {!rows?.length && (
          <Text style={{ padding: 16, color: c.foregroundMuted }}>
            {error || (rows ? "尚未添加服务器" : "读取连接…")}
          </Text>
        )}
      </View>
      {!!error && (
        <Action
          label="重试"
          onPress={() => {
            fail("");
            retry(attempt + 1);
          }}
        />
      )}
      {!!notice && (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: c.foregroundMuted }}
        >
          {notice}
        </Text>
      )}
    </View>
  );
}
function ServerRow({
  r,
  wide,
  divider,
  edit,
  remove,
}: {
  r: ConnectionSummary;
  wide: boolean;
  divider: boolean;
  edit: () => void;
  remove: () => void;
}) {
  const c = useColors();
  const verify = useRpc(verifyConnection);
  const [busy, setBusy] = useState(false);
  const [message, report] = useState("");
  const [failed, setFailed] = useState(false);
  async function check() {
    setBusy(true);
    report("");
    setFailed(false);
    try {
      const { login } = await verify({
        ...r,
        token: "",
        create: false,
        save: false,
      });
      report("已连接 · " + login);
    } catch (e) {
      setFailed(true);
      report(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 12,
          paddingVertical: 6,
          gap: 8,
        },
        divider && { borderTopWidth: 1, borderColor: c.border },
      ]}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text
          numberOfLines={1}
          style={{ color: c.foreground, fontWeight: "600" }}
        >
          {r.id}
        </Text>
        {!wide && (
          <Text
            numberOfLines={1}
            style={{ fontSize: 12, color: c.foregroundMuted }}
          >
            {{ forgejo: "Forgejo", gitea: "Gitea", github: "GitHub" }[r.kind]} ·{" "}
            {r.url}
          </Text>
        )}
        {!!message && (
          <Text
            accessibilityLiveRegion="polite"
            style={{
              fontSize: 12,
              color: failed ? c.statusDanger : c.statusSuccess,
            }}
          >
            {message}
          </Text>
        )}
      </View>
      {wide && (
        <>
          <Text style={{ width: 64, color: c.foregroundMuted }}>
            {{ forgejo: "Forgejo", gitea: "Gitea", github: "GitHub" }[r.kind]}
          </Text>
          <Text
            selectable
            numberOfLines={1}
            style={{ flex: 2, color: c.foregroundMuted }}
          >
            {r.url}
          </Text>
        </>
      )}
      <View
        style={{
          flexDirection: "row",
          width: 142,
          justifyContent: "flex-end",
        }}
      >
        <Action
          label={busy ? "验证中" : "验证"}
          accessibilityLabel={"验证 " + r.id}
          disabled={busy}
          onPress={() => void check()}
        />
        <Action
          label="编辑"
          accessibilityLabel={"编辑 " + r.id}
          icon="Pencil"
          iconOnly
          onPress={edit}
        />
        <Action
          label="删除"
          accessibilityLabel={"删除 " + r.id}
          icon="Trash2"
          iconOnly
          onPress={remove}
        />
      </View>
    </View>
  );
}
function PageTitle({
  title,
  back,
  disabled,
}: {
  title: string;
  back: () => void;
  disabled: boolean;
}) {
  const c = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Action
        label="返回服务器列表"
        icon="ChevronLeft"
        iconOnly
        onPress={back}
        disabled={disabled}
      />
      <Text
        accessibilityRole="header"
        style={{
          fontSize: 18,
          fontWeight: "600",
          color: c.foreground,
          flexShrink: 1,
        }}
      >
        {title}
      </Text>
    </View>
  );
}
function ConnectionForm({
  current,
  back,
  saved,
}: {
  current?: ConnectionSummary;
  back: () => void;
  saved: (row: ConnectionSummary, login: string) => void;
}) {
  const c = useColors();
  const verify = useRpc(verifyConnection);
  const [id, setId] = useState(current?.id ?? "");
  const [kind, setKind] = useState<ConnectionSummary["kind"]>(
    current?.kind ?? "forgejo",
  );
  const [url, setUrl] = useState(current?.url ?? "");
  const [token, setToken] = useState("");
  const [message, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  function edited() {
    report("");
    fail("");
  }
  const connectionId = id.trim() || (kind === "github" ? "github" : "");
  async function submit(save: boolean) {
    setBusy(true);
    edited();
    const record = { id: connectionId, url: url.trim(), kind };
    try {
      const { login } = await verify({
        ...record,
        token,
        create: !current,
        save,
      });
      if (save) {
        setToken("");
        saved({ ...record, url: record.url.replace(/\/+$/, "") }, login);
      }
      report((save ? "已保存，登录账号为 " : "验证成功，登录账号为 ") + login);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const disabled =
    busy ||
    !connectionId ||
    !url.trim() ||
    (!current && kind !== "github" && !token.trim());
  return (
    <View style={{ gap: 10 }}>
      <PageTitle
        title={current ? "编辑 " + current.id : "添加服务器"}
        back={back}
        disabled={busy}
      />
      <View
        style={{
          borderWidth: 1,
          borderColor: c.border,
          borderRadius: 8,
          padding: 8,
        }}
      >
        {!current && (
          <SettingsInput
            label="连接名称"
            placeholder={kind === "github" ? "默认 github" : "例如 team（英文、数字、点、下划线或连字符）"}
            onChangeText={(text) => {
              edited();
              setId(text);
            }}
            disabled={busy}
          />
        )}
        <SettingsSelect
          label="服务类型"
          value={kind}
          options={[
            { label: "Forgejo", value: "forgejo" },
            { label: "Gitea", value: "gitea" },
            { label: "GitHub", value: "github" },
          ]}
          onValueChange={(v) => {
            edited();
            setKind(v);
            if (v === "github") setUrl("https://github.com");
            else if (kind === "github") setUrl("");
          }}
          disabled={busy}
        />
        <SettingsInput
          key={kind}
          label="实例 URL"
          initialValue={url}
          placeholder="https://git.example.com"
          onChangeText={(v) => {
            edited();
            setUrl(v);
          }}
          disabled={busy || kind === "github"}
        />
        <SettingsInput
          label={kind === "github" ? "GitHub 访问令牌" : "访问令牌"}
          secureTextEntry
          placeholder={
            current
              ? "保留现有凭据"
              : kind === "github"
                ? "留空使用 daemon 的 gh 登录"
                : "输入 token"
          }
          onChangeText={(v) => {
            edited();
            setToken(v);
          }}
          disabled={busy}
        />
      </View>
      {!!(error || message) && (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: error ? c.statusDanger : c.statusSuccess }}
        >
          {error || message}
        </Text>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Action
          label="验证连接"
          disabled={disabled}
          onPress={() => void submit(false)}
        />
        <View style={{ flex: 1 }} />
        <Action label="取消" disabled={busy} onPress={back} />
        <Action
          primary
          label={busy ? "处理中…" : "保存"}
          disabled={disabled}
          onPress={() => void submit(true)}
        />
      </View>
    </View>
  );
}
