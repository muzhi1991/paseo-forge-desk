import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ConnectionSettings } from "./client/connectionSettings";
import { Panel } from "./client/panel";
export default function contribute(client: PluginClientContext) {
  const removeSettings = client.addSettingsScreen({
    id: "connections",
    title: "连接设置",
    icon: "Settings",
    Component: ConnectionSettings,
  });
  const removePanel = client.addWorkspacePanel({
    id: "forge-desk",
    title: "Forge Desk",
    icon: "GitPullRequest",
    locations: ["workspace", "explorer"],
    Component: Panel,
  });
  return () => {
    removeSettings();
    removePanel();
  };
}
