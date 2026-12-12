# Paseo Forge Desk

在 Paseo 工作区里处理 Forgejo、Gitea 和 GitHub.com 的 Issue、Pull Request 和里程碑。可以把 Forge Desk 加到右侧 Explorer，也可以在中间标签页打开。窄栏和手机采用单列阅读，宽面板可并排显示列表与详情。

![桌面工作区中，项目文档和右侧 Forge Desk 的议题讨论并排显示](assets/desktop-sidebar.webp)

[桌面 PR 差异](assets/desktop-diff.webp) · [手机 Issue](assets/mobile-issue.webp) · [手机 PR 对话与合并](assets/mobile-pull.webp) · [提交列表](assets/mobile-commits.webp) · [手机逐行差异](assets/mobile-diff.webp)

## 安装

需要 Paseo 0.16.0 或以上。在运行 **Paseo daemon** 的机器上安装 Git 来源的插件：

```sh
paseo plugin install https://github.com/muzhi1991/paseo-forge-desk.git
paseo plugin ls forge-desk
```

状态为 `running` 后，在工作区的 Explorer 点 **＋ → Forge Desk**。要放在中间，使用工作区的新建标签页菜单。更新已有 Git 安装可运行 `paseo plugin update forge-desk`。

## 第一次连接 GitHub

1. 打开 **设置 → 插件 → 已安装 → Forge Desk**。首次打开会进入「添加服务器」。
2. 服务类型选 **GitHub**。URL 自动填为 `https://github.com`，连接名称留空默认用 `github`。添加第二个 GitHub 身份时，填写另一个名称。
3. 粘贴有权访问目标仓库的 **GitHub 访问令牌**。点 **验证连接**，确认显示的是预期账号，然后点 **保存**。如果 daemon 所在用户已经用 `gh auth login` 登录 GitHub.com，也可以留空令牌。
4. 打开含 GitHub remote 的工作区。插件优先匹配 `origin`。如果要查看另一个仓库，打开顶部仓库菜单，选 **搜索其他仓库**。同一菜单可以切换已匹配的直接子模块，或在修改 Git remote 后重新检测。

验证连接检查的是账号身份。使用 fine-grained personal access token 时，在 GitHub 为令牌选择正确的资源所有者和目标仓库，再按需要授予以下仓库权限。组织审批和受保护分支规则仍然生效。

| 要使用的功能 | 建议的 GitHub 仓库权限 |
| --- | --- |
| 查看 Issue、PR、文件与提交 | Issues、Pull requests、Contents 设为 Read |
| 创建或关闭 Issue、管理评论和里程碑 | Issues 设为 Read and write |
| 提交 PR 审查、修改 PR 状态 | Pull requests 设为 Read and write |
| 合并 PR、合并后清理同仓库源分支 | Contents 设为 Read and write；daemon 需要 Git 才能执行源分支清理 |
| 查看 Actions 运行、步骤和日志 | Actions 设为 Read |
| 触发、取消或重新运行工作流 | Actions 设为 Read and write |
| 查看 CI 检查 | Checks 和 Commit statuses 设为 Read |

[GitHub 令牌设置](https://github.com/settings/personal-access-tokens) · [GitHub REST 权限对照](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)

## 连接 Forgejo 或 Gitea

在同一设置页添加服务器，选择实际的服务类型，填一个连接名称（如 `team`）、实例根地址（如 `https://git.example.org`）和该实例签发的访问令牌。验证后保存。实例地址可以含部署子路径，仓库路径和 API 后缀应省略。编辑已有连接时留空令牌会沿用原凭据。已配置的服务器可分别验证、编辑或删除。

凭据由 daemon 保存于 `~/.config/forge-desk/connections.json`。插件写入的文件权限为 `0600`，文件内直接填写的 token 为明文。也可通过 `FORGE_DESK_CONFIG` 指定配置文件，用 `tokenEnv` 引用 daemon 进程可见的环境变量：

```json
{
  "connections": [
    { "id": "team", "kind": "forgejo", "url": "https://git.example.org", "tokenEnv": "FORGE_DESK_TEAM_TOKEN" }
  ]
}
```

## Actions

仓库页的 **Actions** 标签按页列出工作流运行。打开一条运行可查看任务和步骤状态，展开任务可查看最新日志。运行中的详情每 5 秒更新，展开的日志每 10 秒更新；GitHub 有时仅在任务结束后提供日志。面板最多显示最后 300 行、32,000 个字符，完整记录可从运行详情打开原网页。

有写权限时可取消运行或重新运行，也可输入工作流文件名、分支或标签和可选参数，手动触发支持 `workflow_dispatch` 的工作流。Forgejo 需要实例提供 Actions runs/jobs API、仓库开启 Actions，并为令牌授予对应权限。运行、日志和控制接口已对照 Forgejo 17。较旧的 Forgejo 和不同版本的 Gitea 可能只提供部分接口。

## 未读更新


列表右侧的小圆点表示当前账号在该议题或 PR 上有未读通知。列表可见时约每分钟同步一次当前仓库最近的 50 条未读通知，也可以手动刷新。通知范围取决于账号在服务端的关注、参与和提及设置。打开有未读标记的议题或 PR 后，插件会在详情显示时异步同步该条通知的已读状态。同步成功后圆点消失，失败时保留圆点，再次打开会重试。Forgejo/Gitea 令牌需要读取通知权限，同步已读还需要写入通知权限。GitHub 的仓库通知接口需要支持通知的凭据，例如具有 `notifications` 权限且能访问目标仓库的 classic PAT。GitHub 的 fine-grained PAT 可以继续用于议题与 PR 操作，但无法读取这个接口。[GitHub 仓库通知接口](https://docs.github.com/en/rest/activity/notifications#list-repository-notifications-for-the-authenticated-user)

## 在面板里可以做什么

- **Issue 与讨论**：搜索、创建、关闭和重开 Issue；撰写或预览 Markdown，引用回复、编辑或删除评论，使用 @ 和 # 补全，以及从时间线跳到关联的评论、PR 或提交。
- **代码审查**：按文件或单个提交浏览 diff，折叠文件、展开上下文、查看行内高亮。在新旧行上写审查意见，提交评论、批准或要求修改。GitHub 限制作者批准或要求修改自己的 PR。
- **合并**：按仓库允许的方式合并，查看检查结果，并可选择清理符合条件的源分支。提交审查及合并时会校验 PR 的 head。Forgejo 的检测尚未全部通过时，可选择「当检测成功时」并确认预约。预约由 Forgejo 执行，关闭 Paseo 后仍有效。合并前可在对话底部取消预约。
- **里程碑**：创建、修改、关闭、重开，将 Issue 或 PR 关联到里程碑，并按里程碑查找任务。
- **附件**：Forgejo/Gitea 上传到远端评论的附件服务。GitHub 图片走官方附件服务，支持 PNG、JPEG、GIF、WebP，取决于该服务接受的凭据；普通文件可粘贴已有链接。上传图片不会创建仓库文件、提交或分支。Web 端支持设备选图、粘贴或拖入（单文件 2 MiB）；原生 iOS/Android 插件面板当前可选 daemon 工作区文件（单文件 10 MiB），系统相册选择器尚未开放。

支持的 GitHub 服务为 GitHub.com。GitHub Enterprise Server、GitLab、项目看板和独立 Discussions 属于后续范围。设计文档覆盖的范围更广。[功能设计](docs/features.md) · [架构](docs/architecture.md) · [交互原型](docs/interaction.html)

## 开发与依赖

使用 Node.js 22.13 或以上版本：

```sh
npm ci
npm run typecheck
npm test
paseo plugin install "$PWD"
paseo plugin reload forge-desk
```

Git 安装直接加载源码，无需在安装时运行 npm。React、React Native、React Query、Zod 和插件 SDK 由 Paseo 宿主提供。源码内随附 Marked 15.0.12 用于解析 Markdown，以及 diff-match-patch 1.0.5 的差异计算部分用于行内高亮。对应的第三方许可随源码分发。[Marked 许可证](client/vendor/marked/LICENSE.md) · [diff-match-patch 许可证](shared/vendor/diff-match-patch/LICENSE)

维护者可用 `npm pack --dry-run` 检查可分发文件。打包清单只收录运行入口、面板、适配器、共享代码及附带的许可；交互原型、开发截图和测试保留在 Git 仓库中。

## 许可证

原创代码采用 [MIT 许可证](LICENSE)。随附第三方代码适用各自目录内的许可证。
