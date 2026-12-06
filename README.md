# Paseo Forge Desk

在 Paseo 右侧 Explorer 或工作区标签页处理 GitHub、Forgejo 和 Gitea 的议题、PR 与里程碑。两处使用同一个原生面板，按面板宽度布局。窄栏点开任务后显示详情，700 px 起支持列表与详情并排，阅读 diff 时可收起列表。

## 安装

需要 Paseo 0.19.1 或以上。在 daemon 所在机器运行：

```sh
paseo plugin install https://github.com/muzhi1991/paseo-forge-desk.git
paseo plugin ls forge-desk
```

在客户端按提示允许 Forge Desk 运行。在工作区新建标签页时选 **Forge Desk**，或在右侧 Explorer 的面板选择器打开它。

## 连接仓库

在 **设置 → 插件 → 已安装 → Forge Desk** 的「远端服务器」列表点编辑或「添加服务器」，填写实例根 URL 和访问令牌。点击 **验证连接** 查看登录账号，点击 **保存** 验证并写入 daemon。编辑已有连接可留空令牌以沿用原凭据，更换地址时需要重新输入令牌。

GitHub.com 连接选择 **GitHub**，实例地址为 `https://github.com`。首次添加可留空令牌，Forge Desk 将使用 daemon 所在用户的 `gh auth login` 登录；也可输入独立 token。验证连接仅确认登录账号，具体仓库操作仍取决于账号权限、token 权限和分支规则。

如需使用环境变量或配置 SSH 别名，也可在 daemon 主机创建仅自己可读的 `~/.config/forge-desk/connections.json`。服务地址、凭据和仓库清单都放在这台机器上。文件路径可通过 daemon 的 `FORGE_DESK_CONFIG` 环境变量指定。

```json
{
  "connections": [{
    "id": "team",
    "kind": "forgejo",
    "url": "https://forge.example.org",
    "tokenEnv": "FORGE_DESK_TEAM_TOKEN"
  }]
}
```

令牌环境变量需对 daemon 进程可见。也可在权限为 `0600` 的私有连接文件内设置 `token`。Gitea 使用 `"kind": "gitea"`。账号需要目标仓库与议题的读取权限，评论、审查或更改状态还需相应写入权限。打开工作区后，面板从 Git fetch remote 读取仓库路径并匹配已配置的实例。优先使用 origin；没有匹配的 origin 时使用唯一匹配项，有歧义时可手选。仓库菜单首先列出当前工作区的远端和绑定。「子模块」列出根仓库 .gitmodules 中能匹配已配置服务器的直接子模块；无需初始化。「搜索其他仓库」可选择服务器并按名称分页查找该账号有权访问的项目。切换仅影响当前 Forge Desk 标签页。仓库选择器中的「重新检测 Git remote」可用于更换 remote 后刷新。优先使用的 `bindings` 可将工作区 ID 映射到 `{"connection":"team","repo":"team/project"}`。

## 使用与验证

- 讨论支持 Markdown 撰写/预览、格式工具、@ 用户与 bot、# 引用、引用回复、原地编辑、删除、复制 Markdown 和链接。可分别评论、关闭、评论并关闭，或重新打开。GitHub 评论支持上传 PNG、JPEG、GIF 和 WebP。插件按图片内容去重，保存到当前仓库的独立 `forge-desk-attachments` 分支，再把 Markdown 图片插入评论。上传需要仓库 Contents 写权限；删除评论不会删除 Git 中的图片。私有图片由 daemon 按当前账号权限读取。移动 Web 端点图片图标可打开系统照片选择器，过大的静态照片会缩小后上传。Forgejo/Gitea 支持将附件上传到对应的远端评论。浏览器/桌面 Web 视图支持选择、拖入、粘贴文件（每个 2 MiB）；iOS/Android 原生 App 的插件接口尚未开放系统相册选择器，回形针可附加 daemon 工作区内的可见普通文件（每个 10 MiB）。
- PR 支持按文件查看统一 diff、在新旧行起草审查、评论/批准/要求修改，并校验 head。时间线可展开已发布的行评，引用到主讨论。二进制、不可定位或超限的差异可打开原网页。
- 里程碑支持创建、编辑、关闭、重开、关联和筛选。当前实现对接 Forgejo/Gitea REST v1 和 GitHub.com REST API。GitHub Enterprise Server、GitLab、项目看板及独立 Discussions 属后续范围。
- 服务端已在 GitHub.com 私有测试仓库、Forgejo 测试仓库及独立 Gitea 1.24.7 实例做过真实读写验证。原生 iPhone/iPad 的系统输入法、文件选择与浮动键盘仍需设备验收。Markdown 使用 Paseo 宿主渲染，公式展示取决于客户端。审查草稿保存在当前标签页的状态中。
- [功能设计](docs/features.md)、[架构设计](docs/architecture.md)、[交互原型](docs/interaction.html) 描述完整目标体验。

开发验证使用 Node.js 22.13+，运行 `npm ci`、`npm run typecheck`、`npm test`。本地开发可使用 `paseo plugin install "$PWD"` 安装，再用 `paseo plugin reload forge-desk` 加载修改。
