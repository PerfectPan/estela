# @rivus/dsh-estela

Adds an **Estela** View tab beside Chat and Trajectory in DeepSeek Harness (`dsh web`) to inspect the current session's log from disk.

![Estela View inside dsh web showing the request timeline, event ledger, compaction marker, and Model saw context inspector](https://raw.githubusercontent.com/PerfectPan/estela/main/apps/dsh-plugin/screenshots/overview-light.webp)

## What it shows

The Estela View renders the workspace for the active DeepSeek Harness session, computed in your browser from the session log on disk:

- **Model saw:** reconstructs the context the model received at any request (system prompt, tool schemas, compaction summary, earlier messages, and current turn) alongside recorded token counts.
- **Compare:** compares the context of two requests on the same lane, showing input token delta, per-slot event changes, events that entered the context, and events removed by a compaction between them.
- **Compaction visibility:** marks compactions on the timeline, lists events hidden by compaction in **Model saw** and **Compare**, and lets you dim shadowed events in the ledger.
- **Timeline, event ledger, and live follow:** request bars whose height is the context tokens, one row per lane, failed tool markers, and an ordered event ledger grouped by turn or by agent, with filters for requests, tools, and failures, `/` in-session find, and default-on live follow (`Live`/`Paused` toggle) for running sessions.
- **Bottlenecks:** ranks tools by call count, failures, elapsed time, and visible output size, with jumps to failed results and peak requests.
- **List-price cost:** prices recorded tokens per request, turn, lane, and session (with cache hit rate) using the bundled LiteLLM model price snapshot; requests missing input/output tokens, a model name, or a snapshot price are left unpriced with the reason stated (`Cost unavailable: <reason>`) rather than priced as `$0` or estimated, while a request that records 0 tokens costs `$0`.
- **Raw:** loads the original log record on disk for any selected event.
- **Export report:** downloads one self-contained, always-redacted HTML report (`estela-report-<session>.html`) directly in your browser without writing to disk, opening from `file://` with no server.

Missing data is never estimated or invented.

![Compare tab showing context changes across a compaction on the same lane](https://raw.githubusercontent.com/PerfectPan/estela/main/apps/dsh-plugin/screenshots/compare-light.webp)

![Estela View following dsh web dark appearance](https://raw.githubusercontent.com/PerfectPan/estela/main/apps/dsh-plugin/screenshots/overview-dark.webp)

## How it differs from Trajectory

`dsh`'s built-in **Trajectory** view shows first-token latency, decode time, and `dsh`-specific content such as `run_code` source and streaming tool chunks. **Estela** sits beside Chat and Trajectory reading the persisted session log on disk (including sessions created before the plugin was installed, and following active turns live as they flush to disk), adding the reconstructed context the model received at any request (**Model saw**, marking missing parts as unavailable), context diffs between two requests including events removed by compaction (**Compare**), **Bottlenecks**, `/` in-session find, and list-price cost.

## Install

Requires DeepSeek Harness `>=0.2.2-rc.5 <0.3.0-0` (`engines.dsh`) and Node.js `>=24.9.0`. Only the `web` profile (`dsh web`) is supported; dsh Desktop and the TUI profile are not supported.

```sh
dsh plugin --profile web add @rivus/dsh-estela
```

The plugin has no configuration of its own.

## Usage

1. Start `dsh web` and open a session that has already started (or send a first prompt to start one).
2. Select the **Estela** tab beside Chat and Trajectory.
3. Click a request bar on the timeline or an event in the ledger to inspect **Input**, **Output**, **Model saw**, **Compare**, or **Raw**.
4. Click **Export report** to download a redacted standalone HTML report of the active session, or **Go to events** (`⌘K` / `Ctrl+K`) to focus the event ledger and step through events with the arrow keys.

The View follows `dsh`'s appearance setting (light, dark, or system) and language setting (Simplified Chinese for Chinese, English for every other language) live. Language changes translate only the interface; session text stays in its recorded language.

## Limits

- **Current DeepSeek Harness session only:** shows only the active conversation in `dsh web` and reads only DeepSeek Harness session logs.
- **Disk-flushed live follow:** follows durable turns and session renames as `dsh` flushes them to disk rather than token-by-token streaming deltas; toggle **Live** / **Paused** in the ledger toolbar.
- **Blank sessions:** `dsh web` hides View tabs until a turn has started, so the Estela tab does not appear on a blank session.
- **No session browser or ATIF/OTLP exports:** cross-agent session browsing, cross-session comparison, ATIF and OTLP exports, and MCP tools are provided by the [`@rivus/estela`](https://www.npmjs.com/package/@rivus/estela) CLI rather than this plugin.
- **Large sessions:** follows the 12 MB view budget (shortening long text in the overview and loading full text when you select an event) and the 512 MB log decompression limit.

## Privacy

- Runs inside `dsh`'s own process: starts no extra process, listens on no extra port, and registers no HTTP route of its own.
- Read-only: writes nothing to disk (not to session logs, not to `dsh` files, and not to Estela's session index).
- Reads the session log from disk and serves session content over `dsh`'s existing connection, only to `dsh`'s admitted owner.
- Redaction is on by default across the View and error messages, replacing home directory paths and the token patterns listed in [Privacy and redaction](https://perfectpan.github.io/estela/docs/guide/privacy/#what-redaction-covers). Start `dsh` with `ESTELA_REDACT=0` to view recorded session text unredacted; exported HTML reports are always redacted.

## Uninstall

```sh
dsh plugin --profile web remove @rivus/dsh-estela
```

While `dsh web` is running, the Estela tab disappears within a few seconds without restarting `dsh`, and calls to the plugin channel are refused.

## Incompatible `dsh` version

By default, if your `dsh` version is outside `engines.dsh` (`>=0.2.2-rc.5 <0.3.0-0`), `dsh` refuses to install the plugin or disables an installed copy on startup; a specific version pair exempted with `dsh plugin allow-version` can still be installed. See [Troubleshooting: dsh says the plugin is incompatible](https://perfectpan.github.io/estela/docs/guide/troubleshooting/#dsh-says-the-plugin-is-incompatible).

## Documentation

- [DeepSeek Harness plugin guide](https://perfectpan.github.io/estela/docs/guide/dsh-plugin/)
- [Estela documentation](https://perfectpan.github.io/estela/)
- [Source and issues](https://github.com/PerfectPan/estela)

## License

Licensed under `GPL-3.0-only` ([`LICENSE`](LICENSE)). Licenses of bundled third-party code are listed in `dist/THIRD-PARTY-NOTICES.txt`.
