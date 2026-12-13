# Public interface and compatibility

Audience: users who script Estela or connect it to other tools, and maintainers who decide a release's version bump. This document lists what semantic versioning covers for `@rivus/estela` and `@rivus/dsh-estela`, what is experimental, and what is excluded. A change to a covered surface updates this document and the [user guide](../guide/README.md) in the same pull request.

## Version policy

`@rivus/estela` is at 0.x. Until 1.0, a breaking change to a covered surface ships in a minor release with a changeset that says what changed; a fix ships in a patch release. From 1.0, a breaking change to a covered surface needs a major release, a new capability a minor one, and a fix a patch one ([Release Intent](../../CONTRIBUTING.md#release-intent)).

A change is breaking when a script, MCP client, or tool that worked with the previous version stops working or gets a different meaning: a removed or renamed command, option, environment variable, or MCP tool; a new required input; a different default; a different exit code; or a removed or renamed field in an output that is covered here. Adding an optional input, an output field, a command, or a tool is not breaking.

## Covered

### Command line

| Command | Argument | Options |
|---|---|---|
| `estela` | `[session]` (default `ESTELA_PATH`) | `--port <n>` (0–65535; default 7392 or the next free port), `--host <host>` (default `localhost`), `--open` / `--no-open` (default on), `--auth` / `--no-auth` (default on), `--mcp` / `--no-mcp` (default off), `--pick` / `--no-pick`, `--index` / `--no-index` (default on), `--content-index` / `--no-content-index` (default on with the index) |
| `estela build` | `[session]` (default `ESTELA_PATH`, else the bundled demo trace) | `--out-dir <dir>` (default `dist-static`) |
| `estela mcp` | `[session]` (default `ESTELA_PATH`, else every discovered session) | `--index` / `--no-index` (default on; no effect with a session) |
| `estela export-atif` | `[session]` (default `ESTELA_PATH`, else the bundled demo trace) | `--out <file>` (default `estela-<session>.atif.json`) |
| `estela export-otlp` | `[session]` (default `ESTELA_PATH`, else the bundled demo trace) | `--out <file>` (default `estela-<session>.otlp.json`) |

Every command takes `-h` / `--help` and `-v` / `--version`. A session is a session file, `path#sessionId`, or a canonical Estela JSON file; a token after `--` is read as the session, for a path that starts with `-`. Parsing rules that are part of the interface:

- An unknown option, a second session, an option given twice, a toggle written with `=` (`--open=false`), or `-` as an output path is rejected before any session is read.
- A session or option written before a command name (`estela --port 1 build x`) is rejected.
- On the main command, a bare word that names a command is that command; a value with such a name is written `--host=build` or `./build`.
- `--pick` needs an interactive terminal and cannot be combined with a session.
- `--content-index` lets the session browser index redacted replies, recorded reasoning and tool results on demand. `--no-content-index` keeps title and prompt search only. `--no-index` takes precedence and disables all index access. Neither flag clears old data. The [storage limits and deletion instructions](../guide/privacy.md#the-session-index) apply to the local cache. These options leave the terminal picker, MCP search and [Find in session](../guide/workspace.md#find-in-session) unchanged.
- `--host <host>` preserves explicit loopback addresses (`127.0.0.1`, `::1`) in printed and opened URLs, and prints and opens `127.0.0.1` for `0.0.0.0` and `[::1]` for `::`. `--no-auth` and `--mcp` are rejected before any server starts when `--host` is not a loopback address (`localhost`, `127.*`, `::1`).
- `build --out-dir` accepts only a new directory, an empty directory, or a directory whose sole entry is an earlier Estela `index.html` report, and refuses `/`, the working directory, the home directory, symbolic links, and non-directories.
- `export-atif` and `export-otlp` append `-2`, `-3`, … when the default filename already exists (including symbolic links), and refuse to write through a symbolic link passed to `--out`.

The browser tests in `apps/e2e/src/e2e/content-search.e2e.ts` cover the event jump and opt-out on the installed package. Other tests that catch a change include `apps/cli/src/entry/routes.test.ts` (every route, option, default, and both help texts), `apps/cli/src/entry/app.test.ts` (usage failures, `--`, version line), `apps/cli/src/entry/commands/mcp.test.ts` (`mcp --index` / `--no-index`), `apps/cli/test/cli-smoke.test.ts` (`mcp --no-index`), and `apps/e2e/src/cli.smoke.ts` (`--help`, `--version`, an unknown flag, and the bundled skill on the installed tarball).

The wording and layout of `--help`, the progress lines, and error messages are for people and may change in any release.

### Exit codes

| Code | When |
|---|---|
| 0 | Success; `--help`; `--version` |
| 1 | Every failure: a usage error, a session that cannot be loaded, built, or exported, a port or host listen failure, an unsafe output path refusal, a failed index start, no sessions to pick, a cancelled pick, a Node.js version below 24, and any unexpected error |

The failure kinds and their exit code are one table in `apps/cli/src/entry/failure.ts`; a new kind without an entry fails the type check. `app.test.ts` and `cli.smoke.ts` assert exit 1.

### Environment variables

| Variable | Effect | Test |
|---|---|---|
| `ESTELA_PATH` | The default session of every command; empty means none | `apps/cli/src/entry/app.test.ts`; the default is stated in the help text pinned by `routes.test.ts` |
| `ESTELA_MCP_TOKEN` | The bearer token the `--mcp` route requires; unset or empty, the dev server makes one per launch and prints it. Another value than visible ASCII without spaces is a usage error with `--mcp` | `apps/cli/src/entry/app.test.ts`, `apps/cli/src/entry/ui/terminal.test.ts`, `apps/e2e/src/mcp.smoke.ts` |
| `ESTELA_REDACT` | `0` turns redaction off for the local workspace, titles and prompts, and ATIF and OTLP exports. Indexed event text, search excerpts, reports and MCP results always redact | `packages/server/test/content-search.test.ts`, `apps/cli/src/export/write-export.test.ts`, `packages/server/test/agent-tools.test.ts` (S18) |
| `NO_COLOR` | Plain output lines with no escape sequences (also when stdout is not a terminal) | `apps/cli/src/entry/ui/terminal.test.ts`, `cli-smoke.test.ts` |
| `XDG_CACHE_HOME` | Where the session index lives (`$XDG_CACHE_HOME/rivus-estela/`) | `packages/runtime-node` index tests |
| `ANTIGRAVITY_GEMINI_DIR`, `AUGGIE_CODING_AGENT_DIR`, `AUGMENT_CACHE_DIR`, `CLAUDE_CONFIG_DIR`, `CLINE_SESSION_DATA_DIR`, `CLINE_DATA_DIR`, `CLINE_DIR`, `CODEX_HOME`, `COPILOT_HOME`, `DSH_HOME`, `DIMCODE_HOME`, `GEMINI_CLI_HOME`, `GOOSE_PATH_ROOT`, `GROK_HOME`, `KIMI_CODE_HOME`, `XDG_DATA_HOME`, `PI_CODING_AGENT_DIR`, `QODER_CONFIG_DIR`, `QWEN_HOME`, `ZCODE_STORAGE_DIR` | The agents' own home overrides, read as each agent reads them | the session readers' tests in `@rivus/agent-kit` |

### Session locations

The default locations and home overrides in [Supported agents](../guide/supported-agents.md#where-sessions-are-found). Dropping an agent, or no longer finding sessions at a documented location, is breaking. A new agent version whose log format the reader rejects is fixed in a patch release.

### MCP tools

Covered: the ten tool names, their input schemas (property names, types, ranges, defaults, and that unknown properties are rejected), and their result fields (property names, types, and literal values), as listed in the [MCP tools reference](mcp-tools.md#inputs) and [Results](mcp-tools.md#results); the 40,000-character bound; the `@e<n>` / `@l<n>` id forms; and that results and errors are always redacted. Tests: `packages/server/src/agent-tools/inputs.test.ts` (schemas and error texts), `packages/server/src/agent-tools/*.test.ts` (result shapes, bounds, and truncation), `packages/server/test/agent-tools.test.ts` (tool list, schemas, walk, hostile session), `apps/e2e/src/mcp.smoke.ts` (S17, S18, S19, and the `--mcp` HTTP route on the installed tarball), `apps/cli/test/cli-smoke.test.ts` (S10, `mcp --no-index`).

In `estela_get_event`, `event.original` and agent-specific extra properties inside `event.payload` come from the agent's log and are not covered. Error texts are for people: Estela's part starts with `estela_<tool>: <field>:` for an invalid input, and DevFrame adds its own prefix.

The HTTP route `/__estela/__mcp` exists only with `--mcp`, which needs a loopback `--host`, and is covered as a route serving the same ten tools. A request needs `Authorization: Bearer <token>` with the token from `ESTELA_MCP_TOKEN` or the one printed at startup, a loopback `Host`, and either no `Origin` header or a loopback one (HTTP 401 otherwise); the route answers no CORS preflight, and the one-time code does not gate it. The startup lines `MCP: <url>` and `MCP header: Authorization: Bearer <token>` (`$ESTELA_MCP_TOKEN` in place of a token the user set) are covered. Test: `apps/e2e/src/mcp.smoke.ts`.

### Report file

`build` and "Export report" write one `index.html` that opens from `file://` with no server, always redacted, holding the view of every event and the originals of the first 2,000 events or 20 MB. Covered: that it is one self-contained file and that it is redacted. Its internal layout (the embedded `report-trace` JSON) is not covered. Tests: `apps/e2e/src/e2e/report.e2e.ts` (S9), `apps/cli/test/report-build.test.ts`.

### ATIF export

The mapping in [Export formats](export-formats.md#atif), pinned to ATIF v1.8, including the `extra.estela` fields it names. Moving to another ATIF version is breaking. Tests: `packages/kernel/src/export-atif.test.ts`, `export-atif-cost.test.ts`, `apps/cli/src/export/write-export.test.ts` (A1, A2); `node scripts/validate-exports.mjs` runs Harbor's validator by hand.

### List prices

Cost numbers depend on the price snapshot bundled with each release; every cost names its snapshot. A new snapshot that changes amounts is not breaking.

### dsh plugin (`@rivus/dsh-estela`)

The DeepSeek Harness plugin is published as `@rivus/dsh-estela` for the `web` profile (see [DeepSeek Harness plugin](../guide/dsh-plugin.md)). Covered:

- The package name (`@rivus/dsh-estela`), installing with `dsh plugin --profile web add @rivus/dsh-estela`, and removing with `dsh plugin --profile web remove @rivus/dsh-estela`.
- The conversation View tab labeled "Estela" beside Chat and Trajectory for sessions that have started, including in-view "Export report" that downloads one self-contained, always-redacted HTML report without writing to disk.
- The supported DeepSeek Harness version range in `engines.dsh` (`>=0.2.2-rc.5 <0.3.0-0`).
- Redaction on by default, with `ESTELA_REDACT=0` in the `dsh` process environment disabling redaction for the live View; exported reports always redact.
- No plugin configuration.

Its version policy is the same 0.x policy as `@rivus/estela`: a breaking change to a covered surface ships in a minor release before 1.0 (and a major release from 1.0), and a fix ships in a patch release. Narrowing the `engines.dsh` range is breaking and ships in a minor release while on 0.x.

Tests: `apps/dsh-plugin/src/package.test.ts` (manifest fields and `engines.dsh`), `apps/dsh-plugin/src/host/channel.test.ts` and `channel-report.test.ts` (redaction, always-redacted report export, owner-only access, failure modes), `apps/dsh-plugin/src/host/sessions.test.ts` and `stale.test.ts` (snapshot guarantees), `apps/dsh-plugin/test/worker-report.test.ts` (worker report build and CSP), and `apps/dsh-plugin/test/package-artifacts.test.ts` (packed tarball and bundle boundaries).

## Experimental

- **OTLP export.** `export-otlp` pins the OpenTelemetry GenAI semantic conventions `gen-ai-dev/1.42.0-dev`, a development version with no release. Attribute names follow that version and will change when a released version is pinned, possibly in a minor release even after 1.0. The command and its options are covered; the span and attribute mapping is not. Tests: `packages/kernel/src/export-otlp.test.ts`.

## Not covered

- **Workspace packages.** `@rivus/estela-server`, `-rpc`, `-kernel`, `-schema`, `-runtime-node`, and `-web` are private and bundled into the CLI and dsh plugin; `@rivus/estela` exports no programmatic API.
- **dsh plugin internals.** The plugin's RPC channel and endpoint names, the `<estela-workspace>` custom element and its `source` property, the files inside the `@rivus/dsh-estela` package, and the wording of notices inside the View.
- **The canonical trace JSON format** (`schema: "estela"`). It has no version field and changes in place; no command writes it, and a file from another version may not load.
- **The session index** (`index.sqlite`): a cache, rebuilt on any layout or version change.
- **DevFrame's RPC** between the bundled server and web app, its shared state, and its files (`~/.devframe/instances/`, `~/.estela/devframe/`).
- **URLs** inside the web app other than the server path `/__estela/`, trace ids, and the web interface's layout and wording.
- **Names from before the rename to Estela** (`@rivus/agent-trace`, `AGENT_TRACE_*`): not read.
