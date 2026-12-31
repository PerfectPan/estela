# Estela

English | [简体中文](README.zh-CN.md)

[![npm](https://img.shields.io/npm/v/@rivus/estela)](https://www.npmjs.com/package/@rivus/estela)
[![Node.js](https://img.shields.io/node/v/@rivus/estela)](https://nodejs.org)
[![License: GPL-3.0-only](https://img.shields.io/npm/l/@rivus/estela)](LICENSE)

**Estela** inspects agent sessions from local logs in your browser — rebuilding the context the model received at each request (system prompt, tool definitions, earlier messages, and the current turn), showing what compaction removed, and pricing recorded tokens at list rates. Anything a log does not record is shown as `unavailable`, never estimated.

_Estela_ is Spanish for a ship's wake: the trail left on the water. Agents leave detailed logs behind too, and when an agent goes wrong you want to know why it acted that way, what a compaction took out of view, and where the tokens and money went — all on `localhost`, without sending data off your machine.

Website and live demo: [estela.run](https://estela.run/) · [User guide](https://estela.run/docs/guide/).

![The Estela workspace: a session's timeline of requests and a compaction, the event ledger, and the context the model saw at one request](docs/assets/workspace-dark.webp)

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

Requires Node.js 24 or later, on macOS, Linux, or Windows. Run directly without installing (`npx @rivus/estela`, `pnpm dlx @rivus/estela`, `yarn dlx @rivus/estela` on Yarn 2+, or `bunx @rivus/estela`), or install the `estela` command globally (`npm install -g @rivus/estela`, `pnpm add -g @rivus/estela`, or `bun add -g @rivus/estela`):

```sh
npm install -g @rivus/estela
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

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, required checks, and how to submit a change.

## Acknowledgments

- [DevFrame](https://github.com/devframes/devframe) powers the local server, streaming RPC, and MCP host.
- [Bombshell](https://github.com/bombshell-dev) ([`@bomb.sh/router`](https://github.com/bombshell-dev/router) and [`@clack/prompts`](https://github.com/bombshell-dev/clack)) powers CLI routing and terminal prompts.

## License

[GPL-3.0-only](LICENSE). See [third-party notices](third-party-notices.md) for the licenses of included third-party components.
