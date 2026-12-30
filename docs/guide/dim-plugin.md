# Dim plugin

`@rivus/dim-estela` embeds the Estela workspace inside Dim Web (`dimcode-alpha`, Rust rewrite) as a `session-panel` extension, reading the active branch and its forked ancestor segments directly through Dim's `timelineStore` without opening a port or running a separate CLI server.

> Note: Dim's Rust rewrite and plugin runtime (`dimcode-alpha` `0.1.0-alpha.41`, `@arcships/rutis` `0.26.0`) are in alpha. `@rivus/dim-estela` is experimental and currently installed from a local build rather than npm.

## Install

Enable Dim's Node.js runtime first (disabled by default in a fresh Dim home), then follow the [build, pack, extract, and install steps](../../apps/dim-plugin/README.md#install) to install the plugin directory and confirm `estela` reports `running` in `dima plugin list`:

```sh
dima runtime config node --source system
dima runtime install node
dima plugin install /path/to/dim-plugin
dima plugin list
```

The plugin has zero runtime dependencies and requires no `npm install`, `package-lock.json`, or `node_modules` directory inside the installed folder. It registers no HTTP route of its own, starts no extra process, and writes nothing to disk.

## What the panel shows

Open a conversation in Dim Web and choose **Estela** under **Plugins**. The panel displays the workspace for the active session branch:

- Session metrics row above the timeline: duration, turns, requests, tokens, and list-price cost, plus compactions, subagents, and failed tool calls when recorded.
- An **Export report** button that downloads one self-contained, always-redacted HTML report (`estela-report-<session>.html`) directly through your browser without writing files to disk.
- Timeline of requests, lanes, and compactions, plus [Bottlenecks](workspace.md#bottlenecks) and [Find in session](workspace.md#find-in-session).
- Event ledger (by turn or by agent) with automatic refresh when a running branch settles.
- Inspector with **Input**, **Output**, **Model saw**, **Compare**, and **Raw**.

At Dim Web's default narrow sidebar width (around 419 px, draggable up to 55%), the workspace stacks the event ledger above the inspector automatically. When no event is selected, the inspector collapses to a single-line bottom bar so the ledger keeps the full height. Selecting an event opens the inspector below with a horizontally scrollable tab strip, and clicking the close button collapses it back.

The panel follows Dim's theme (`light` / `dark`) and locale (`zh-CN` for Chinese, `en` otherwise) live.

## Branch ancestry and redaction

For forked branches, the host walks `timelineStore.branches` from the active branch up to its ancestors and queries every segment in order so pre-fork prompts, system prompts, tool definitions, and compactions remain intact in **Model saw** and **Compare**.

Redaction is on by default across the panel and error messages, replacing home directory paths and the token patterns listed in [Privacy and redaction](privacy.md#what-redaction-covers). Start Dim with `ESTELA_REDACT=0` in its daemon environment to view recorded text unredacted; exported HTML reports are always redacted.

## Limits

- **Alpha host API:** verified against `dimcode-alpha` `0.1.0-alpha.41` and `@arcships/rutis` `0.26.0`. Upstream Dim upgrades may require rebuilding or updating the plugin.
- **No CLI session browser or ATIF/OTLP exports:** Dim Web's `session-panel` shows the active branch only. Dim's terminal UI does not support plugin slash commands.
- **Independent from `@rivus/agent-kit`'s DimCode reader:** `@rivus/agent-kit` reads legacy DimCode `0.5.27` SQLite databases (`~/.dimcode/v2/dimcode.sqlite`). The Dim plugin reads the Rust rewrite's Timeline directly through `timelineStore`.

## Uninstall

Remove the plugin from Dim:

```sh
dima plugin remove estela
```
