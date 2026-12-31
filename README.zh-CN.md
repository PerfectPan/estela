<!-- source-blob: 8c605d9f9ee92ade3cb4155597c17a1def916be5 -->

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <img src="docs/assets/logo.svg" width="96" height="96" alt="Estela">
</p>

<h1 align="center">Estela</h1>

<p align="center">
  <strong>从本机日志检查代理会话，查看已记录的上下文、Token 用量，以及可按目录价计算的费用。</strong>
</p>

<p align="center">
  <a href="https://estela.run/">网站</a> · <a href="https://estela.run/docs/guide/">文档</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@rivus/estela"><img src="https://img.shields.io/npm/v/@rivus/estela?style=flat-square" alt="npm 版本"></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/node/v/@rivus/estela?style=flat-square" alt="Node.js 24 或更高版本"></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/@rivus/estela?style=flat-square" alt="GPL-3.0-only"></a>
</p>

<p align="center">
  <img src="docs/assets/workspace-dark.webp" width="800" alt="Estela 工作区：一个会话的请求时间线与一次上下文压缩、事件列表，以及某个请求时模型看到的上下文">
</p>

```sh
npx @rivus/estela
```

也可使用 `pnpm dlx @rivus/estela`、`yarn dlx @rivus/estela`（Yarn 2+）或 `bunx @rivus/estela`。

需要 Node.js 24 或更高版本，支持 macOS、Linux 和 Windows。它列出本机代理的会话，并在浏览器中打开。任何数据都不会离开本机。

## 用途

_Estela_ 在西班牙语中指船驶过水面留下的航迹。代理运行后也会在本机留下详细的日志；当代理出错时，你需要知道它当时实际看到了什么。Estela 仅凭日志回答三个问题：

- **代理为什么这样做？** 对任意请求，Estela 重建模型收到的上下文：系统提示词、工具、之前的消息和当前轮次。
- **上下文压缩移除了什么？** 它显示压缩把哪些事件移出了模型的视野，并对比压缩前后的上下文。
- **Token 和钱花在哪里？** 它按请求、轮次、子代理和会话显示记录的 Token 数及其目录价。

日志未记录的内容显示为 `unavailable`，从不估算。

## 功能

- **会话浏览器。** 本机所有会话集中在一个列表中，最新的在前，显示轮次、请求、Token、时长，并标记上下文压缩、子代理和失败的工具调用。可按代理、项目和标记过滤，也可搜索标题、你输入的提示词、回复、日志记录的推理和工具结果。打开匹配正文的会话时，工作区会直接选中对应事件。
- **[对比会话](docs/guide/workspace.zh-CN.md#对比会话)。** 在本地查看器中选择两次运行，查看目录价费用、Token 数、时长和工具失败次数的变化，对比单次请求峰值和上下文压缩前后主代理的输入量变化。
- **[在会话中查找](docs/guide/workspace.zh-CN.md#在会话中查找)。** 按 `/` 搜索已加载的事件，范围覆盖所有轮次和子代理。时间线标出匹配位置，按 `Enter` 和 `Shift+Enter` 可前后跳转。离线报告和 dsh 插件也支持这项功能。
- **时间线与事件列表。** 每个请求一根柱（高度为输入 Token），每个子代理一行，上下文压缩处标出压缩前后的 Token；所有事件按顺序排列，可按轮次或按代理分组，并支持实时跟踪运行中的会话。
- **[瓶颈分析](docs/guide/workspace.zh-CN.md#瓶颈分析)。** 按调用次数、失败次数、时长或可见输出量给工具排序。可跳转到失败结果、最慢调用，或目录价费用最高、Token 数最多、时长最长的请求。
- **模型所见。** 任意事件处的上下文，按槽位列出，附代理记录的 Token 数和被压缩移除的事件。
- **对比。** 并排对比两个请求的上下文：哪些事件进入了上下文、哪些被压缩隐藏，以及系统提示词或工具是否变化。
- **花费。** 按请求、轮次、子代理和会话显示所记录 Token 的目录价，以及缓存占比；不完整的合计会说明遗漏了多少个请求。
- **报告与导出。** 一个可分享的已脱敏 `index.html`，一个供 Harbor 使用的 ATIF v1.8 轨迹，一个供 Langfuse、LangSmith 或 Phoenix 使用的 OTLP/JSON trace。
- **MCP 工具。** `estela mcp` 让代理找到之前的会话，并读取某个失败请求时模型看到的内容。
- **DeepSeek Harness 插件。** 在 `dsh web` 中安装 `@rivus/dsh-estela`，即可在 Chat 和 Trajectory 旁直接打开当前会话的 Estela 工作区；见[DeepSeek Harness 插件](docs/guide/dsh-plugin.zh-CN.md)。
- **Dim 插件（实验性）。** `@rivus/dim-estela` 将 Estela 工作区嵌入 Dim Web（`dimcode-alpha`）；见[Dim 插件](docs/guide/dim-plugin.zh-CN.md)。

## 支持的代理

| 代理 | 会话位置 |
|---|---|
| Antigravity CLI | `~/.gemini/antigravity-cli/brain/` |
| Auggie CLI | `~/.augment/sessions-v2/` |
| Claude Code | `~/.claude/projects/` |
| Cline CLI | `~/.cline/data/sessions/` |
| Codex | `~/.codex/sessions/`、`~/.codex/archived_sessions/` |
| DeepSeek Harness | `~/.dsh/sessions/` |
| DimCode | `~/.dimcode/v2/dimcode.sqlite` |
| Gemini CLI | `~/.gemini/tmp/` |
| GitHub Copilot CLI | `~/.copilot/session-state/` |
| Goose | `~/.local/share/goose/sessions/sessions.db` |
| Grok Build | `~/.grok/sessions/` |
| Kilo CLI | `~/.local/share/kilo/kilo.db` |
| Kimi Code | `~/.kimi-code/sessions/` |
| OpenCode | `~/.local/share/opencode/opencode.db` |
| Pi | `~/.pi/agent/sessions/` |
| Qoder CLI | `~/.qoder/projects/` |
| Qwen Code | `~/.qwen/projects/` |
| ZCode | `~/.zcode/cli/db/db.sqlite` |

各代理的主目录覆盖变量都会生效。各代理日志记录的内容（系统提示词、工具定义、用量、子代理、上下文压缩）不同，见[支持的代理](docs/guide/supported-agents.zh-CN.md)。

## 隐私

Estela 在本地读取会话日志。CLI 开发服务器（`@rivus/estela`）监听 `localhost`。`~/.cache/rivus-estela/` 中的缓存保存标题、路径、统计数字以及每个会话最多 200 条你输入的提示词，**这些内容不脱敏**。在会话浏览器中跨会话搜索还会缓存脱敏后的回复、推理和工具结果，每个会话最多 32 KiB。使用 `--no-content-index` 可跳过正文索引，使用 `--no-index` 可跳过全部索引。这两个选项都不会清除已有数据。DeepSeek Harness 插件（`@rivus/dsh-estela`）在 `dsh` 内部读取日志，不监听端口，也不创建这个索引。

脱敏会替换主目录、已知格式的令牌以及 `PASSWORD=` 这类带名称凭据的值。搜索片段和报告中仍可能保留文件内容和未识别的密钥。分享报告前请先阅读。存储上限和清除缓存的方法见[隐私与脱敏](docs/guide/privacy.zh-CN.md)。

## 文档

- [用户指南](docs/guide/README.zh-CN.md)：入门、概念、工作区、支持的代理、报告与导出、MCP 工具、DeepSeek Harness 插件、Dim 插件、隐私与脱敏、故障排查。
- [公共接口](docs/reference/public-interface.zh-CN.md)：命令、选项、退出码、环境变量，以及 semver 覆盖的范围。
- [导出格式](docs/reference/export-formats.zh-CN.md)：ATIF 和 OTLP 的映射。
- [架构](docs/architecture/overview.zh-CN.md)、[开发设置](docs/development/setup.zh-CN.md)、[视觉设计](docs/design/README.md)、[贡献指南](CONTRIBUTING.md)和[安全策略](SECURITY.md)。

## 开发

本仓库是一个 pnpm workspace。从源码构建需要 Node.js `^26.13.1`；构建出的 CLI 在 Node.js 24 或更高版本上运行。

```sh
pnpm install
pnpm build
node apps/cli/dist/bin.mjs
```

[CONTRIBUTING.md](CONTRIBUTING.md) 中有首次贡献的步骤和检查。

## 致谢

- [DevFrame](https://github.com/devframes/devframe)：驱动本地服务、流式 RPC 与 MCP 宿主。
- [Bombshell](https://github.com/bombshell-dev)（[`@bomb.sh/router`](https://github.com/bombshell-dev/router) 与 [`@clack/prompts`](https://github.com/bombshell-dev/clack)）：驱动 CLI 路由与终端交互提示。

## 许可证

GPL-3.0-only。见 [LICENSE](LICENSE)。
