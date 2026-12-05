import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Panel } from "./client/panel";
export default function contribute(client: PluginClientContext) {
  return client.addWorkspacePanel({
    id: "forge-desk",
    title: "Forge Desk",
    icon: "GitPullRequest",
    locations: ["workspace", "explorer"],
    Component: Panel,
  });
}
