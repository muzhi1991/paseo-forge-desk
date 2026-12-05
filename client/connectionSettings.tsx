import React, { useEffect, useState } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsInput,
  SettingsSection,
  SettingsSelect,
} from "@getpaseo/plugin/client/ui";
import {
  listConnections,
  verifyConnection,
  type ConnectionSummary,
} from "../shared/connectionSettings";

export function ConnectionSettings() {
  const list = useRpc(listConnections);
  const [rows, setRows] = useState<ConnectionSummary[]>();
  const [selected, select] = useState("");
  const [error, setError] = useState("");
  const [message, report] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    list({})
      .then((result) => {
        if (active) {
          setRows(result);
          select(result[0]?.id ?? "");
        }
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [list, attempt]);
  if (!rows)
    return (
      <SettingsSection title="Forge 连接">
        <SettingsAction
          label={error || "读取连接…"}
          actionLabel="重试"
          disabled={!error}
          onPress={() => {
            setError("");
            retry(attempt + 1);
          }}
        />
      </SettingsSection>
    );
  return (
    <ConnectionForm
      key={selected}
      rows={rows}
      selected={selected}
      select={(id) => {
        report("");
        select(id);
      }}
      message={message}
      report={report}
      saved={(record) => {
        setRows((prev) => [
          ...(prev ?? []).filter((x) => x.id !== record.id),
          record,
        ]);
        select(record.id);
      }}
    />
  );
}
function ConnectionForm({
  rows,
  selected,
  select,
  saved,
  message,
  report,
}: {
  rows: ConnectionSummary[];
  selected: string;
  select: (id: string) => void;
  saved: (row: ConnectionSummary) => void;
  message: string;
  report: (message: string) => void;
}) {
  const current = rows.find((x) => x.id === selected);
  const verify = useRpc(verifyConnection);
  const [id, setId] = useState(selected);
  const [kind, setKind] = useState<ConnectionSummary["kind"]>(
    current?.kind ?? "forgejo",
  );
  const [url, setUrl] = useState(current?.url ?? "");
  const [token, setToken] = useState("");
  const [inputVersion, resetInput] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  function edited() {
    report("");
    fail("");
  }
  async function submit(save: boolean) {
    setBusy(true);
    edited();
    const record = { id: id.trim(), url: url.trim(), kind };
    try {
      const { login } = await verify({
        ...record,
        token,
        create: !current,
        save,
      });
      if (save) {
        setToken("");
        resetInput((v) => v + 1);
        saved(record);
      }
      report((save ? "已保存，登录账号为 " : "验证成功，登录账号为 ") + login);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const disabled =
    busy || !id.trim() || !url.trim() || (!current && !token.trim());
  return (
    <SettingsSection title="Forge 连接">
      {!!rows.length && (
        <SettingsSelect
          label="连接"
          value={selected}
          options={[
            ...rows.map((x) => ({ label: x.id, value: x.id })),
            { label: "添加连接", value: "" },
          ]}
          onValueChange={select}
          disabled={busy}
        />
      )}
      {!current && (
        <SettingsInput
          label="连接名称"
          placeholder="home"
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
        ]}
        onValueChange={(v) => {
          edited();
          setKind(v);
        }}
        disabled={busy}
      />
      <SettingsInput
        label="实例 URL"
        initialValue={url}
        placeholder="https://git.example.com"
        onChangeText={(v) => {
          edited();
          setUrl(v);
        }}
        disabled={busy}
      />
      <SettingsInput
        key={inputVersion}
        label="访问令牌"
        secureTextEntry
        placeholder={current ? "保留现有凭据" : "输入 token"}
        onChangeText={(v) => {
          edited();
          setToken(v);
        }}
        disabled={busy}
      />
      <SettingsAction
        label="验证连接"
        hint={message}
        error={error}
        actionLabel={busy ? "处理中…" : "验证"}
        disabled={disabled}
        onPress={() => void submit(false)}
      />
      <SettingsAction
        label="保存连接"
        actionLabel="保存"
        disabled={disabled}
        onPress={() => void submit(true)}
      />
    </SettingsSection>
  );
}
