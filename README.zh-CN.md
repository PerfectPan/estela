<!-- source-blob: 4e4b499c7ead6f971b538d56760bd3bda5d1ee58 -->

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

_Estela_ 在西班牙语中指船驶过水面留下的航迹。代理运行后也会在本机留下详细的日志，**Estela** 在浏览器中就地读取这些日志——重建每次请求时模型收到的上下文（系统提示词、工具定义、之前的消息与当前轮次），展示上下文压缩移除了什么，并按目录价计算所记录 Token 的费用，数据不会离开本机。日志未记录的内容显示为 `unavailable`，从不估算。

## 功能

- **浏览与检索本机会话。** 将本机所有会话集中在一个列表中，最新的在前，显示轮次、请求、Token、时长，并标记上下文压缩、子代理和失败的工具调用。可按代理、项目和标记过滤，搜索标题、你输入的提示词、回复、日志记录的推理和工具结果，打开匹配正文的会话时直接选中对应事件。
- **重建模型所见。** 按槽位检查任意事件处的上下文，附代理记录的 Token 数和被压缩移除的事件。
- **追踪时间线、上下文压缩与上下文对比。** 每个请求一根柱（高度为输入 Token），每个子代理一行，上下文压缩处标出压缩前后的 Token；所有事件按顺序排列，可按轮次或按代理分组，并支持实时跟踪运行中的会话；还能并排对比两个请求的上下文，查看哪些事件进入了上下文、哪些被压缩隐藏，以及系统提示词或工具是否变化。
- **在会话中查找文字。** 按 `/` [搜索已加载的事件](docs/guide/workspace.zh-CN.md#在会话中查找)，范围覆盖所有轮次和子代理；时间线标出匹配位置，按 `Enter` 和 `Shift+Enter` 可前后跳转——离线报告和 dsh 插件也支持这项功能。
- **定位工具与请求瓶颈。** 按调用次数、失败次数、耗时或可见输出量给工具排序，并可跳转到失败结果、最慢调用，或目录价费用最高、Token 数最多、时长最长的请求（[瓶颈分析](docs/guide/workspace.zh-CN.md#瓶颈分析)）。
- **计算目录价费用并对比会话。** 按请求、轮次、子代理和会话显示所记录 Token 的目录价及缓存占比（不完整的合计会说明遗漏了多少个请求），并在本地查看器中[对比两次运行](docs/guide/workspace.zh-CN.md#对比会话)，查看目录价费用、Token 数、时长、工具失败次数、请求峰值以及压缩前后主代理输入量的变化。
- **分享脱敏报告并导出追踪数据。** 生成可离线分享的单文件已脱敏 `index.html` 报告、供 Harbor 使用的 ATIF v1.8 轨迹，或供 Langfuse、LangSmith、Phoenix 使用的 OTLP/JSON trace。
- **接入代理与宿主插件。** 启动 `estela mcp`，让代理通过十个只读 stdio MCP 工具查找历史会话并读取失败请求时模型看到的内容；也可在 `dsh web` 中安装 `@rivus/dsh-estela`（[DeepSeek Harness 插件](docs/guide/dsh-plugin.zh-CN.md)），或将 `@rivus/dim-estela` 嵌入 Dim Web（`dimcode-alpha`，见[Dim 插件](docs/guide/dim-plugin.zh-CN.md)，实验性）。

## 安装

需要 Node.js 24 或更高版本，支持 macOS、Linux 和 Windows。无需安装即可直接运行（见[快速开始](#快速开始)），也可全局安装 `estela` 命令：

```sh
npm install -g @rivus/estela
# or: pnpm add -g @rivus/estela
# or: bun add -g @rivus/estela
```

### 从源码构建

本仓库是一个 pnpm workspace。从源码构建需要 Node.js `^26.13.1`；构建出的 CLI 在 Node.js 24 或更高版本上运行。在仓库根目录运行以下命令，生成 `apps/cli/dist/bin.mjs`：

```sh
pnpm install
pnpm build
node apps/cli/dist/bin.mjs
```

## 快速开始

```sh
npx @rivus/estela
# or: pnpm dlx @rivus/estela
# or: yarn dlx @rivus/estela   # Yarn 2+
# or: bunx @rivus/estela
```

Estela 会扫描本机受支持代理的会话目录，在 `http://localhost:7392` 启动本地服务，并在默认浏览器中打开会话浏览器。

## 用法

打开单个会话日志（或 `path#sessionId`）、在终端中选择会话、导出脱敏 HTML 报告或 ATIF/OTLP JSON，或启动 stdio MCP 服务：

```sh
npx @rivus/estela path/to/session.jsonl
npx @rivus/estela --pick
npx @rivus/estela build path/to/session.jsonl --out-dir report
npx @rivus/estela export-atif path/to/session.jsonl --out run.atif.json
npx @rivus/estela export-otlp path/to/session.jsonl --out run.otlp.json
npx @rivus/estela mcp
```

完整选项与配置示例见[入门](docs/guide/getting-started.zh-CN.md)、[报告与导出](docs/guide/exports.zh-CN.md)和[MCP 工具](docs/guide/mcp.zh-CN.md)。

### 支持的代理

`Antigravity CLI` · `Auggie CLI` · `Claude Code` · `Cline CLI` · `Codex` · `DeepSeek Harness` · `DimCode` · `Gemini CLI` · `GitHub Copilot CLI` · `Goose` · `Grok Build` · `Kilo CLI` · `Kimi Code` · `OpenCode` · `Pi` · `Qoder CLI` · `Qwen Code` · `ZCode`

各代理的主目录环境变量覆盖都会生效。各代理日志记录的内容（系统提示词、工具定义、用量、子代理、上下文压缩）不同，默认日志路径与记录字段见[支持的代理](docs/guide/supported-agents.zh-CN.md)。

### 隐私与脱敏

Estela 在本地只读检查会话日志，不修改原文件也不发送遥测；CLI 开发服务器（`@rivus/estela`）默认监听 `localhost`，浏览器 URL 使用不透明会话 ID 而非文件路径。`~/.cache/rivus-estela/` 中的仅属主可读写缓存（POSIX 权限 `0600`）保存标题、路径、统计数字以及每个会话最多 200 条你输入的提示词（**不脱敏**），并在跨会话搜索时缓存每个会话最多 32 KiB 的脱敏回复、推理和工具结果。使用 `--no-content-index` 可跳过正文片段索引，使用 `--no-index` 可跳过读写缓存；两者都不会清除已有数据，DeepSeek Harness 插件（`@rivus/dsh-estela`）在 `dsh` 内部读取日志，不监听端口也不创建该索引。脱敏（无论 `ESTELA_REDACT` 如何设置，报告始终执行脱敏）会将主目录替换为 `~`，并替换已知 API 密钥/令牌格式、私钥块以及 `PASSWORD=` 等带名称凭据的值；搜索片段和报告中仍可能保留文件内容和未识别的密钥，分享报告前请先检查。脱敏边界、存储上限和删除缓存的方法见[隐私与脱敏](docs/guide/privacy.zh-CN.md)。

## 文档

- [用户指南](docs/guide/README.zh-CN.md)：入门、概念、工作区、支持的代理、报告与导出、MCP 工具、DeepSeek Harness 插件、Dim 插件、隐私与脱敏、故障排查。
- [公共接口](docs/reference/public-interface.zh-CN.md)：命令、选项、退出码、环境变量，以及 semver 覆盖的范围。
- [导出格式](docs/reference/export-formats.zh-CN.md)：ATIF 和 OTLP 的映射。
- [架构](docs/architecture/overview.zh-CN.md)、[开发设置](docs/development/setup.zh-CN.md)、[视觉设计](docs/design/README.md)、[贡献指南](CONTRIBUTING.md)和[安全策略](SECURITY.md)。

## 参与贡献

开发环境、提交前检查和贡献流程见[贡献指南](CONTRIBUTING.md)。

## 致谢

- [DevFrame](https://github.com/devframes/devframe)：驱动本地服务、流式 RPC 与 MCP 宿主。
- [Bombshell](https://github.com/bombshell-dev)（[`@bomb.sh/router`](https://github.com/bombshell-dev/router) 与 [`@clack/prompts`](https://github.com/bombshell-dev/clack)）：驱动 CLI 路由与终端交互提示。

## 许可证

[GPL-3.0-only](LICENSE)。随项目分发的第三方组件及其许可证见[第三方声明](third-party-notices.md)。
