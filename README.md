<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="docs/assets/logo.svg" width="96" height="96" alt="Estela">
</p>

<h1 align="center">Estela</h1>

<p align="center">
  <strong>Inspect agent sessions from local logs, including recorded context, token usage, and list-price cost where available.</strong>
</p>

<p align="center">
  <a href="https://estela.run/">Website</a> · <a href="https://estela.run/docs/guide/">Docs</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@rivus/estela"><img src="https://img.shields.io/npm/v/@rivus/estela?style=flat-square" alt="npm version"></a>
  <a href="https://nodejs.org"><img src="https://img.shields.io/node/v/@rivus/estela?style=flat-square" alt="Node.js 24 or later"></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/@rivus/estela?style=flat-square" alt="GPL-3.0-only"></a>
</p>

<p align="center">
  <img src="docs/assets/workspace-dark.webp" width="800" alt="The Estela workspace: a session's timeline of requests and a compaction, the event ledger, and the context the model saw at one request">
</p>

```sh
npx @rivus/estela
```

Also works with `pnpm dlx @rivus/estela`, `yarn dlx @rivus/estela` (Yarn 2+), or `bunx @rivus/estela`.

Needs Node.js 24 or later, on macOS, Linux, or Windows. It lists the sessions of the agents on this machine and opens them in your browser. Nothing leaves your machine.

## Why

_Estela_ is Spanish for a ship's wake: the trail left on the water. Agents leave detailed logs behind too, and when an agent goes wrong you want to know what it actually had in front of it. Estela answers three questions from the logs alone:

- **Why did the agent do that?** For any request, Estela rebuilds the context the model received: the system prompt, the tools, the earlier messages, and the current turn.
- **What did a compaction remove?** It shows which events a compaction took out of the model's view, and compares the context before and after.
- **Where did the tokens and money go?** It shows the recorded tokens per request, turn, subagent, and session, and their list price.

Anything a log does not record is shown as `unavailable`, never estimated.

## Features

- **Session browser.** Every session on this machine in one list, newest first, with turns, requests, tokens, duration, and marks for compaction, subagents, and failed tool calls. Filter by agent, project and flag. Search titles, your prompts, replies, recorded reasoning and tool results. Open a content match at the event that contains it.
- **[Compare sessions](docs/guide/workspace.md#compare-sessions).** Pick two runs in the local viewer to see how list cost, tokens, time and tool failures changed. Compare request peaks and main-agent input growth around compactions.
- **[Find in session](docs/guide/workspace.md#find-in-session).** Press `/` to search the loaded events across turns and subagents. See matches on the timeline and jump between them with `Enter` and `Shift+Enter`. Works offline in a report and inside the dsh plugin.
- **Timeline and ledger.** One bar per request (height is the input tokens), one row per subagent, compactions marked with the tokens before and after; every event in order, by turn or by agent, with live follow for running sessions.
- **[Bottlenecks](docs/guide/workspace.md#bottlenecks).** Rank tools by calls, failures, elapsed time, or visible output size. Jump to a failed result, the slowest call, or the request with the highest list cost, token count, or duration.
- **Model saw.** The context at any event, slot by slot, with the token counts the agent recorded and the events a compaction removed.
- **Compare.** The context of two requests side by side: what entered, what a compaction hid, and whether the system prompt or tools changed.
- **Cost.** The list price of the recorded tokens per request, turn, subagent, and session, with cache shares; partial sums say how many requests they leave out.
- **Reports and exports.** One redacted `index.html` to share, an ATIF v1.8 trajectory for Harbor, and an OTLP/JSON trace for Langfuse, LangSmith, or Phoenix.
- **MCP tools.** `estela mcp` lets an agent find an earlier session and read what its model saw at a failing request.
- **DeepSeek Harness plugin.** Install `@rivus/dsh-estela` into `dsh web` to open the Estela workspace for the current session beside Chat and Trajectory; see [DeepSeek Harness plugin](docs/guide/dsh-plugin.md).
- **Dim plugin (experimental).** `@rivus/dim-estela` embeds the Estela workspace inside Dim Web (`dimcode-alpha`); see [Dim plugin](docs/guide/dim-plugin.md).

## Supported agents

| Agent | Sessions found in |
|---|---|
| Antigravity CLI | `~/.gemini/antigravity-cli/brain/` |
| Auggie CLI | `~/.augment/sessions-v2/` |
| Claude Code | `~/.claude/projects/` |
| Cline CLI | `~/.cline/data/sessions/` |
| Codex | `~/.codex/sessions/`, `~/.codex/archived_sessions/` |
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

Each agent's home override is honored. What each agent's log records (system prompt, tool definitions, usage, subagents, compaction) differs; see [Supported agents](docs/guide/supported-agents.md).

## Privacy

Estela reads session logs locally. The CLI dev server (`@rivus/estela`) binds `localhost`. Its cache in `~/.cache/rivus-estela/` stores titles, paths, numbers and up to 200 of your prompts per session **without redaction**. Searching across sessions in the session browser also caches up to 32 KiB of redacted replies, reasoning and tool results per session. Use `--no-content-index` to skip this additional cache or `--no-index` to skip both. Neither flag erases existing data. The DeepSeek Harness plugin (`@rivus/dsh-estela`) reads logs inside `dsh` without opening a port or creating this index.

Redaction replaces home directories, known token shapes and the values of labelled credentials such as `PASSWORD=`. File contents and unrecognized secrets can remain in search excerpts and reports. Read a report before sharing it. See [Privacy and redaction](docs/guide/privacy.md) for the limits and how to delete the cache.

## Documentation

- [User guide](docs/guide/README.md): getting started, concepts, the workspace, supported agents, reports and exports, MCP tools, DeepSeek Harness plugin, Dim plugin, privacy and redaction, troubleshooting.
- [Public interface](docs/reference/public-interface.md): commands, options, exit codes, environment variables, and what semver covers.
- [Export formats](docs/reference/export-formats.md): the ATIF and OTLP mappings.
- [Architecture](docs/architecture/overview.md), [development setup](docs/development/setup.md), [visual design](docs/design/README.md), [contributing](CONTRIBUTING.md), and [security](SECURITY.md).

## Development

The repository is a pnpm workspace. Building from source needs Node.js `^26.13.1`; the built CLI runs on Node.js 24 or later.

```sh
pnpm install
pnpm build
node apps/cli/dist/bin.mjs
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the first-contribution steps and the checks.

## Acknowledgments

- [DevFrame](https://github.com/devframes/devframe) powers the local server, streaming RPC, and MCP host.
- [Bombshell](https://github.com/bombshell-dev) ([`@bomb.sh/router`](https://github.com/bombshell-dev/router) and [`@clack/prompts`](https://github.com/bombshell-dev/clack)) powers CLI routing and terminal prompts.

## License

GPL-3.0-only. See [LICENSE](LICENSE).
