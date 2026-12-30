# User guide

Estela reads the session logs that agents keep on your machine and shows them in a local web page: every session in one list, and for one session its requests, events, token counts, list cost, and the context the model received at each request.

## Quick start

Requires Node.js 24 or later. No global install needed:

```sh
npx @rivus/estela
npx @rivus/estela path/to/session.jsonl
npx @rivus/estela build path/to/session.jsonl
npx @rivus/estela mcp
```

- The first command browses every local session at `http://localhost:7392`.
- The second opens one session file directly.
- The third exports a redacted single-file HTML report.
- The fourth starts the read-only stdio MCP server.

See [Getting started](getting-started.md) for global installation, `--pick`, `--port`, and search options.

## Guides

Read in this order if you are new:

1. [Getting started](getting-started.md): install, run, open a session.
2. [Concepts](concepts.md): session, turn, request, event, lane, compaction, "Model saw", and `unavailable`.
3. [The workspace](workspace.md): the timeline, the ledger, the inspector tabs, Compare, and cost.

Then, as needed:

- [Supported agents](supported-agents.md): where each agent's sessions are found and what each agent's log records.
- [Reports and exports](exports.md): a static report to share, and ATIF and OTLP files for other tools.
- [MCP tools](mcp.md): let an agent inspect earlier sessions.
- [DeepSeek Harness plugin](dsh-plugin.md): view the current session inside `dsh web` without running the CLI.
- [Dim plugin](dim-plugin.md): view the current session inside Dim Web (`dimcode-alpha`, experimental).
- [Privacy and redaction](privacy.md): what stays local, what redaction covers, what a report still contains.
- [Troubleshooting](troubleshooting.md): Node version, ports, unreadable files, the index cache.

Reference: [command line and public interface](../reference/public-interface.md), [export formats](../reference/export-formats.md), [MCP tools](../reference/mcp-tools.md).
