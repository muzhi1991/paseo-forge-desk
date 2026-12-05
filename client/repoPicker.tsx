import React, { useState } from "react";
import { View } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { searchRepositories } from "../shared/contracts";
import { Action, Field, Row, Txt, useDebounce } from "./ui";
import { PickerPage } from "./menu";

type Choice = { connection: string; repo: string };
export function RepoPicker({
  choices,
  modules,
  connections,
  selected,
  choose,
  refresh,
}: {
  choices: Choice[];
  modules: Choice[];
  connections: string[];
  selected?: Choice | null;
  choose: (row: Choice, browse: boolean) => void;
  refresh: () => void;
}) {
  const [page, show] = useState<"root" | "search" | "modules">("root");
  const [connection, server] = useState(selected?.connection ?? connections[0]);
  const [text, search] = useState("");
  const query = useDebounce(text.trim());
  const lookup = useRpc(searchRepositories);
  function row(r: Choice, browse: boolean) {
    const active =
      r.connection === selected?.connection && r.repo === selected?.repo;
    return (
      <Action
        key={JSON.stringify([r.connection, r.repo])}
        icon={active ? "Check" : "GitFork"}
        active={active}
        label={r.connection + " · " + r.repo}
        onPress={() => choose(r, browse)}
      />
    );
  }
  if (page === "root")
    return (
      <View style={{ alignItems: "flex-start" }}>
        {choices.map((r) => row(r, false))}
        {!!modules.length && (
          <Action
            label={"子模块（" + modules.length + "）"}
            icon="Layers"
            onPress={() => show("modules")}
          />
        )}
        {!!connections.length && (
          <Action
            label="搜索其他仓库"
            icon="Search"
            onPress={() => show("search")}
          />
        )}
        <Action
          label="重新检测 Git remote"
          icon="RefreshCw"
          onPress={refresh}
        />
      </View>
    );
  return (
    <View style={{ gap: 4 }}>
      <Row>
        <Action
          label="返回仓库菜单"
          icon="ChevronLeft"
          iconOnly
          onPress={() => show("root")}
        />
        <Txt bold>{page === "search" ? "搜索其他仓库" : "子模块"}</Txt>
      </Row>
      {page === "modules" ? (
        <View style={{ alignItems: "flex-start" }}>
          {modules.map((r) => row(r, true))}
        </View>
      ) : (
        <>
          {connections.length > 1 && (
            <Row>
              {connections.map((id) => (
                <Action
                  key={id}
                  label={id}
                  active={id === connection}
                  onPress={() => server(id)}
                />
              ))}
            </Row>
          )}
          <Field
            value={text}
            onChangeText={search}
            placeholder="按仓库名搜索"
            maxLength={256}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {query === text.trim() && (
            <PickerPage
              key={JSON.stringify([connection, query])}
              queryKey={["forge-desk-repo-search", connection, query]}
              limit={20}
              load={(page) => lookup({ connection, q: query, page })}
              entry={(repo) => ({
                label: repo,
                selected:
                  connection === selected?.connection &&
                  repo === selected?.repo,
              })}
              select={(repo) => choose({ connection, repo }, true)}
            />
          )}
        </>
      )}
    </View>
  );
}
