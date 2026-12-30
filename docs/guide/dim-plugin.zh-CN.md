<!-- source-blob: db04f52e634e59c59fc5375c0f82cc6780369095 -->

# Dim 插件

`@rivus/dim-estela` 将 Estela 工作区以 `session-panel` 扩展的形式嵌入 Dim Web（`dimcode-alpha`，Rust 重写版），直接通过 Dim 的 `timelineStore` 读取当前分支及其分叉祖先段，无需监听端口或启动独立的 CLI 服务器。

> 说明：Dim 的 Rust 重写版和插件运行时（`dimcode-alpha` `0.1.0-alpha.41`、`@arcships/rutis` `0.26.0`）处于 alpha 阶段。`@rivus/dim-estela` 仍为实验性插件，目前需从本地构建安装，尚未发布到 npm。

## 安装

先启用 Dim 的 Node.js 运行时（全新 Dim 主目录下默认关闭），再按[构建、打包、解压与安装步骤](../../apps/dim-plugin/README.md#install)安装插件目录，并在 `dima plugin list` 中确认 `estela` 状态为 `running`：

```sh
dima runtime config node --source system
dima runtime install node
dima plugin install /path/to/dim-plugin
dima plugin list
```

该插件没有运行时依赖，安装目录内无需 `npm install`、`package-lock.json` 或 `node_modules`。它不注册自己的 HTTP 路由，不启动额外进程，也不向磁盘写入任何内容。

## 面板展示的内容

在 Dim Web 中打开一个会话，从 **插件** 菜单选择 **Estela**。面板展示当前会话分支的工作区：

- 时间线上方的单行会话指标：时长、轮次、请求、Token 和目录价费用，以及日志有记录时的上下文压缩、子代理和失败工具调用数。
- **导出报告** 按钮：直接通过浏览器下载一个自包含且始终脱敏的 HTML 报告（`estela-report-<session>.html`），不向磁盘写入文件。
- 请求、泳道和上下文压缩时间线，以及[瓶颈分析](workspace.zh-CN.md#瓶颈分析)和[在会话中查找](workspace.zh-CN.md#在会话中查找)。
- 事件列表（按轮次或按代理分组），运行中的分支结束回合时自动刷新。
- 检查器，包含 **输入**、**输出**、**模型所见**、**对比** 和 **原始记录** 五个标签页。

在 Dim Web 默认的窄侧栏宽度（约 419 px，可拖拽至最宽 55%）下，工作区会自动将事件列表堆叠在检查器上方。未选中事件时，检查器收起为单行底部提示条，让事件列表保留完整高度；选中事件后，检查器在下方展开并提供可横向滚动的标签栏，点击关闭按钮即可再次收起。

面板会实时跟随 Dim 的主题（`light` / `dark`）和语言（中文为 `zh-CN`，其余为 `en`）。

## 分支祖先与脱敏

对于分叉分支，宿主会从当前分支沿父指针向上遍历 `timelineStore.branches` 并按顺序查询每一段，确保分叉前的用户提示词、系统提示词、工具定义和上下文压缩在 **模型所见** 和 **对比** 中保持完整。

面板和错误消息默认开启脱敏，替换主目录路径以及[隐私与脱敏](privacy.zh-CN.md#脱敏覆盖的范围)中列出的令牌模式。在 Dim 守护进程环境中设置 `ESTELA_REDACT=0` 可以查看未脱敏的记录文本；导出的 HTML 报告始终脱敏。

## 限制

- **Alpha 宿主 API：** 已在 `dimcode-alpha` `0.1.0-alpha.41` 和 `@arcships/rutis` `0.26.0` 上验证。上游 Dim 升级可能需要重新构建或适配插件。
- **不包含 CLI 会话浏览器或 ATIF/OTLP 导出：** Dim Web 的 `session-panel` 仅展示当前分支；Dim 的终端界面不支持插件斜杠命令。
- **独立于 `@rivus/agent-kit` 的 DimCode 读取器：** `@rivus/agent-kit` 读取的是旧版 DimCode `0.5.27` 的 SQLite 数据库（`~/.dimcode/v2/dimcode.sqlite`）。Dim 插件直接通过 `timelineStore` 读取 Rust 重写版的 Timeline。

## 卸载

从 Dim 中移除插件：

```sh
dima plugin remove estela
```
