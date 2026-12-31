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

_Estela_ is Spanish for a ship's wake: the trail left on the water. Agents leave detailed logs behind too, and **Estela** reads them locally in your browser — rebuilding the context the model received at each request (system prompt, tool definitions, earlier messages, and the current turn), showing what compaction removed, and pricing recorded tokens at list rates, without sending data off your machine. Anything a log does not record is shown as `unavailable`, never estimated.

## Features

- **Browse and search local sessions.** Every session on this machine in one list, newest first, with turns, requests, tokens, duration, and marks for compaction, subagents, and failed tool calls. Filter by agent, project, and flag, search titles, your prompts, replies, recorded reasoning, and tool results, and open a content match at the event that contains it.
- **Reconstruct what the model saw.** Inspect the context at any event, slot by slot, with the token counts the agent recorded and the events a compaction removed.
- **Trace timelines, compactions, and context diffs.** Read one bar per request (height is input tokens), one row per subagent, and compaction boundaries marked with tokens before and after; view every event in order by turn or by agent with live follow for running sessions, and compare the context of two requests side by side to see what entered, what compaction hid, and whether the system prompt or tools changed.
- **Find text inside a session.** Press `/` to [search the loaded events](docs/guide/workspace.md#find-in-session) across turns and subagents, see matches on the timeline, and jump between them with `Enter` and `Shift+Enter` — including offline in a report and inside the dsh plugin.
- **Rank tool and request bottlenecks.** Sort tools by calls, failures, elapsed time, or visible output size, and jump to a failed result, the slowest call, or the request with the highest list cost, token count, or duration ([Bottlenecks](docs/guide/workspace.md#bottlenecks)).
- **Price recorded tokens and compare sessions.** View the list price of recorded tokens per request, turn, subagent, and session with cache shares (partial sums state how many requests they leave out), and [compare two runs](docs/guide/workspace.md#compare-sessions) in the local viewer to see how list cost, tokens, time, tool failures, request peaks, and main-agent input growth around compactions changed.
- **Share redacted reports and export traces.** Build one standalone redacted `index.html` report to share offline, an ATIF v1.8 trajectory for Harbor, or an OTLP/JSON trace for Langfuse, LangSmith, or Phoenix.
- **Connect agents and harnesses.** Start `estela mcp` so an agent can find an earlier session and read what its model saw at a failing request through ten read-only stdio MCP tools, install `@rivus/dsh-estela` into `dsh web` ([DeepSeek Harness plugin](docs/guide/dsh-plugin.md)), or embed `@rivus/dim-estela` inside Dim Web (`dimcode-alpha`; see [Dim plugin](docs/guide/dim-plugin.md), experimental).

## Installation

Requires Node.js 24 or later on macOS, Linux, or Windows. Run directly without installing (see [Quick start](#quick-start)), or install the `estela` command globally:

```sh
npm install -g @rivus/estela
# or: pnpm add -g @rivus/estela
# or: bun add -g @rivus/estela
```

### Build from source

The repository is a pnpm workspace. Building from source requires Node.js `^26.13.1`; the built CLI runs on Node.js 24 or later. Run these commands from the repository root to produce `apps/cli/dist/bin.mjs`:

```sh
pnpm install
pnpm build
node apps/cli/dist/bin.mjs
```

## Quick start

```sh
npx @rivus/estela
# or: pnpm dlx @rivus/estela
# or: yarn dlx @rivus/estela   # Yarn 2+
# or: bunx @rivus/estela
```

Estela scans the session folders of the supported agents on this machine, starts a local server on `http://localhost:7392`, and opens the session browser in your default browser.

## Usage

Open a single session log (or `path#sessionId`), pick a session in the terminal, export a redacted HTML report or ATIF/OTLP JSON, or start the stdio MCP server:

```sh
npx @rivus/estela path/to/session.jsonl
npx @rivus/estela --pick
npx @rivus/estela build path/to/session.jsonl --out-dir report
npx @rivus/estela export-atif path/to/session.jsonl --out run.atif.json
npx @rivus/estela export-otlp path/to/session.jsonl --out run.otlp.json
npx @rivus/estela mcp
```

See [Getting started](docs/guide/getting-started.md), [Reports and exports](docs/guide/exports.md), and [MCP tools](docs/guide/mcp.md) for all options and setup examples.

### Supported agents

`Antigravity CLI` · `Auggie CLI` · `Claude Code` · `Cline CLI` · `Codex` · `DeepSeek Harness` · `DimCode` · `Gemini CLI` · `GitHub Copilot CLI` · `Goose` · `Grok Build` · `Kilo CLI` · `Kimi Code` · `OpenCode` · `Pi` · `Qoder CLI` · `Qwen Code` · `ZCode`

Each agent's home environment override is honored. What each agent's log records (system prompt, tool definitions, usage, subagents, compaction) differs; see [Supported agents](docs/guide/supported-agents.md) for default log locations and recorded fields.

### Privacy and redaction

Estela reads session logs locally without modifying them or sending telemetry; the CLI dev server (`@rivus/estela`) binds `localhost` by default and uses opaque session IDs instead of file paths in browser URLs. Its owner-only cache in `~/.cache/rivus-estela/` (`0600` on POSIX) stores titles, paths, counts, and up to 200 of your prompts per session **without redaction**, plus up to 32 KiB of redacted replies, reasoning, and tool results per session for cross-session search. Use `--no-content-index` to skip content excerpts or `--no-index` to skip reading and writing the cache; neither flag erases existing data, and the DeepSeek Harness plugin (`@rivus/dsh-estela`) reads logs inside `dsh` without opening a port or creating this index. Redaction (always applied to reports regardless of `ESTELA_REDACT`) replaces home directories (`~`), known API key/token formats, private-key blocks, and labelled credential values such as `PASSWORD=`; file contents and unrecognized secrets can remain in search excerpts and reports, so read a report before sharing it. See [Privacy and redaction](docs/guide/privacy.md) for redaction and cache limits and how to remove the cache.

## Documentation

- [User guide](docs/guide/README.md): getting started, concepts, the workspace, supported agents, reports and exports, MCP tools, DeepSeek Harness plugin, Dim plugin, privacy and redaction, troubleshooting.
- [Public interface](docs/reference/public-interface.md): commands, options, exit codes, environment variables, and what semver covers.
- [Export formats](docs/reference/export-formats.md): the ATIF and OTLP mappings.
- [Architecture](docs/architecture/overview.md), [development setup](docs/development/setup.md), [visual design](docs/design/README.md), [contributing](CONTRIBUTING.md), and [security](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, required checks, and how to submit a change.

## Acknowledgments

- [DevFrame](https://github.com/devframes/devframe) powers the local server, streaming RPC, and MCP host.
- [Bombshell](https://github.com/bombshell-dev) ([`@bomb.sh/router`](https://github.com/bombshell-dev/router) and [`@clack/prompts`](https://github.com/bombshell-dev/clack)) powers CLI routing and terminal prompts.

## License

[GPL-3.0-only](LICENSE). See [third-party notices](third-party-notices.md) for the licenses of included third-party components.
