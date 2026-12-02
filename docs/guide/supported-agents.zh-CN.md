> 中文阅读版。以英文原文 docs/guide/supported-agents.md 为准。

<!-- source-blob: 297b99b4c2a849f7f12f1ec5102decf7aee01b90 -->

# 支持的代理

Estela 读取十八个代理的日志。读取器位于 [`@rivus/agent-kit`](https://www.npmjs.com/package/@rivus/agent-kit) 0.30.0 中，已打包进 CLI。

## 会话位置

| 代理 | 默认位置 | 主目录覆盖变量 |
|---|---|---|
| Antigravity CLI | `~/.gemini/antigravity-cli/brain/<conversation-id>/.system_generated/logs/transcript_full.jsonl`，缺少完整记录时读取同目录的 `transcript.jsonl` | `ANTIGRAVITY_GEMINI_DIR` |
| Auggie CLI | `~/.augment/sessions-v2/<project>/<session-id>.jsonl` | `AUGGIE_CODING_AGENT_DIR`、`AUGMENT_CACHE_DIR` |
| Claude Code | `~/.claude/projects/` | `CLAUDE_CONFIG_DIR` |
| Cline CLI | `~/.cline/data/sessions/<session-id>/<session-id>.messages.json` | `CLINE_SESSION_DATA_DIR`、`CLINE_DATA_DIR`、`CLINE_DIR` |
| Codex | `~/.codex/sessions/**/rollout-*.jsonl`、`~/.codex/archived_sessions/**/rollout-*.jsonl` | `CODEX_HOME` |
| DeepSeek Harness | `~/.dsh/sessions/<cwd>/<session-id>/session.v4.jsonl.zstd` | `DSH_HOME` |
| DimCode | `~/.dimcode/v2/dimcode.sqlite` | `DIMCODE_HOME` |
| Gemini CLI | `~/.gemini/tmp/**/chats/*.jsonl`，以及没有同目录 `.jsonl` 文件的旧版 `*.json` 对话 | `GEMINI_CLI_HOME` |
| GitHub Copilot CLI | `~/.copilot/session-state/<session-id>/events.jsonl` | `COPILOT_HOME` |
| Goose | `~/.local/share/goose/sessions/sessions.db` | `GOOSE_PATH_ROOT`、`XDG_DATA_HOME` |
| Grok Build | `~/.grok/sessions/<cwd>/<session-id>/` | `GROK_HOME` |
| Kilo CLI | `~/.local/share/kilo/kilo.db` | `XDG_DATA_HOME` |
| Kimi Code | `~/.kimi-code/sessions/<work-dir>/<session-id>/agents/main/wire.jsonl` | `KIMI_CODE_HOME` |
| OpenCode | `~/.local/share/opencode/opencode.db` | `XDG_DATA_HOME` |
| Pi | `~/.pi/agent/sessions/<cwd>/<time>_<id>.jsonl` | `PI_CODING_AGENT_DIR` |
| Qoder CLI | `~/.qoder/projects/<cwd>/<session-id>.jsonl` | `QODER_CONFIG_DIR` |
| Qwen Code | `~/.qwen/projects/<cwd>/chats/<session-id>.jsonl` | `QWEN_HOME` |
| ZCode | `~/.zcode/cli/db/db.sqlite` | `ZCODE_STORAGE_DIR` |

在 Estela 运行环境中设置了主目录覆盖变量时，它会替换对应代理的默认主目录，行为与代理自身一致。设置 `CLAUDE_CONFIG_DIR` 后，仅存在于 `~/.claude` 下的会话不会被列出。

Claude Code、Qoder CLI 和 Qwen Code 的子代理文件会显示在其父会话中。一个 OpenCode、DimCode、Goose、Kilo CLI 或 ZCode 数据库包含多个会话，每个会话按 `<database>#<sessionId>` 打开，例如 `opencode.db#<sessionId>`。无论会话文件位于何处，也可以通过路径直接打开（见[入门](getting-started.zh-CN.md#打开单个会话)）。

目录不存在的代理会显示 0 个会话，并列出 Estela 检查过的目录。不在此表中的代理不会被读取。

## 各代理记录的内容

Estela 能展示什么取决于代理写入日志的内容。下表依据各读取器声明的能力，以及 `packages/server/src/sessions/conformance.test.ts` 所运行的 `fixtures/sessions/<agent>/conformance/` 下的一致性测试夹具整理。「测试版本」在套件源码或 README 明确说明读取器已在该版本上验证或采集时列出代理版本，并附上一致性测试夹具中记录的日志格式版本；若两者均无记录，则标为「未记录」。能力列中的「未记录」表示该代理的日志不保存相应数据，「未读取」表示读取器不从日志中读取该数据，无论代理是否记录；两种情况下，该代理的所有会话在对应视图中均显示 `unavailable` 或「—」。

| 代理 | 测试版本 | 系统提示词 | 工具定义 | 用量 | 缓存 Token 类别 | 子代理 | 上下文压缩 | 时长 | 钩子 |
|---|---|---|---|---|---|---|---|---|---|
| Antigravity CLI | 1.5.10 | 未读取 | 未读取 | 按请求 | 仅读取 | 是 | 是，不含 Token 数 | 未读取 | 未读取 |
| Auggie CLI | 1.2.3（格式 v3） | 未读取 | 未读取 | 按请求 | 读取、写入 | 是 | 是，含压缩前 Token 数 | 未记录 | 未读取 |
| Claude Code | 未记录 | 来自提示词快照（Claude Code 2.1.268 及更高版本） | 来自提示词快照（2.1.268 及更高版本） | 按请求 | 读取、写入（5 分钟和 1 小时） | 是 | 是，含压缩前后 Token 数 | 是 | 是 |
| Cline CLI | 3.0.76（格式 v1） | 是 | 未读取 | 按轮次（仅输入） | 读取、写入 | 是 | 是，不含 Token 数 | 未记录 | 未读取 |
| Codex | 未记录 | 当 rollout 有记录时（较旧的 rollout 不记录） | 当 rollout 有记录时 | 按请求 | 读取，有记录时含写入 | 是 | 是，含压缩前 Token 数 | 是 | 是 |
| DeepSeek Harness | 格式 v4（代理版本未记录） | 是 | 是 | 按请求 | 读取、写入 | 是（本地子代理） | 是，含 Token 数 | 是 | 是 |
| DimCode | 0.5.27 | 未读取 | 未读取 | 按用量记录（见下文） | 读取、写入 | 是 | 是，含 Token 数 | 按运行 | 未读取 |
| Gemini CLI | 未记录 | 未记录 | 未记录 | 按请求 | 仅读取 | 未记录 | 是，含 Token 数 | 未记录 | 未记录 |
| GitHub Copilot CLI | 1.0.114（格式 v1） | 是 | 未记录 | 按请求 | 读取、写入 | 是 | 是，含 Token 数 | 是 | 是 |
| Goose | 1.61.1（schema 18） | 未读取 | 未读取 | 按请求 | 读取、写入 | 是 | 是，不含 Token 数 | 未记录 | 未读取 |
| Grok Build | 格式 v1（代理版本未记录） | 当会话目录包含提示词文件时 | 当会话目录包含工具文件时 | 按轮次（见下文） | 读取、写入 | 是 | 是，含 Token 数 | 是 | 是 |
| Kilo CLI | 7.8.40 | 未读取 | 未读取 | 按请求 | 读取、写入 | 是 | 是，不含 Token 数 | 是 | 未读取 |
| Kimi Code | 2.6.0（wire 协议 1.5） | 是 | 当 wire 有记录时 | 按请求 | 读取、写入 | 是 | 是，含 Token 数 | 是 | 是 |
| OpenCode | 未记录 | 未记录 | 未记录 | 按请求 | 读取、写入 | 是 | 是，含压缩前 Token 数 | 是 | 未记录 |
| Pi | 格式 v3（代理版本未记录） | 当系统消息有记录时 | 当系统消息有记录时 | 按请求 | 读取、写入 | 未记录 | 是，含 Token 数 | 未记录 | 未记录 |
| Qoder CLI | 1.1.88 | 未读取 | 未读取 | 按请求 | 读取、写入（5 分钟和 1 小时） | 是 | 是，含 Token 数 | 未读取 | 是 |
| Qwen Code | 0.29.1 | 未读取 | 未读取 | 按请求 | 仅读取 | 是 | 是，含 Token 数 | 是 | 是 |
| ZCode | 未记录 | 按对话 | 未读取 | 按请求 | 读取、写入 | 是 | 是，含 Token 数 | 是 | 未读取 |

Estela 读取每个代理的请求、Token 用量和模型产生的推理文本。只要代理记录了缓存读取和缓存写入类别，请求的输入 Token 就包含这些类别。

当日志未记录系统提示词或工具定义时，[模型所见](concepts.zh-CN.md#模型所见)中的对应槽位显示为 `unavailable`，[对比](workspace.zh-CN.md#对比)也不会对它们进行比较。

## 已知限制

- **Grok Build 仅按轮次记录用量。** 每个 Grok Build 请求覆盖整整一轮（包括其中多次模型调用以及在轮次内完成的子代理），因此一个 Grok Build 会话中每轮只有一条请求，而不是每次模型调用一条。Grok Build 也会在日志中记录自己的每轮费用；Estela 改为显示已记录 Token 的目录价（[费用](workspace.zh-CN.md#费用)）。
- **DimCode 按结算记录用量，而不是按模型调用。** 每个 DimCode 请求对应 DimCode 用量台账中的一行。一次代理运行可能写入多行，一行也可能涵盖多次模型调用。
- **输出速度（Beta）需要单次请求耗时。** 只按轮次或按运行记录时长的代理（Claude Code、Codex、Grok Build、Kimi Code、DimCode）或不记录时长的代理不会显示输出速度（见[输出速度](workspace.zh-CN.md#输出速度beta)）。
- **子代理的日志可能缺失。** 会话记录了某个子代理、但它自己的日志已不存在或无法读取时，时间线仍会显示它的泳道，标注「日志不可用」，其中没有事件。
- **会话列表可能落后于运行中的子代理。** 有独立日志的子代理可能跑在会话列表前面：列表在父会话自身的日志变化时才重新计算该会话的数字。
- **不显示代理自行记录的费用。** OpenCode、Pi、Grok Build、Kilo CLI、ZCode 和 DimCode 会记录各自的费用。Estela 改为显示已记录 Token 的目录价（Codex 的优先服务等级按其倍率计算），因此显示的费用可能与这些代理自身记录的金额不同。
- **新日志格式会被拒绝而不是猜测。** 当代理新版本以读取器未知的方式更改日志格式时，会话会显示「无法读取」以及文件、行号和原因，而不会展示不完整的会话。更新后的读取器在 `@rivus/agent-kit` 发布后，Estela 会发布补丁版本，更新即可恢复读取（`npx @rivus/estela@latest`）。可在 [issue 追踪器](https://github.com/PerfectPan/estela/issues/new/choose)报告未支持的格式（见[故障排查](troubleshooting.zh-CN.md#显示无法读取的会话)）。
- **单行错误会被跳过。** 不是 JSON 的行会被跳过并计入统计，会话的其余部分仍会正常加载。
