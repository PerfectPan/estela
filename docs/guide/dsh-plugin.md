# DeepSeek Harness plugin

`@rivus/dsh-estela` embeds the Estela workspace directly inside DeepSeek Harness (`dsh web`) as a View tab beside Chat and Trajectory, so you can inspect the current session without leaving `dsh` or starting a separate CLI server.

## Install

Install the plugin into the `web` profile, start `dsh web`, and open a conversation that has already started (a blank conversation shows no View tabs yet, which is separate from an existing owner session waiting for its first flushed log):

```sh
dsh plugin --profile web add @rivus/dsh-estela
dsh web
```

The plugin has no configuration of its own. It runs inside `dsh`'s own process, starts no extra process, listens on no extra port, and registers no HTTP route of its own. It reads the session log from disk and serves session content over `dsh`'s existing connection, only to `dsh`'s admitted owner.

Only the `web` profile is supported; dsh Desktop and the TUI profile are not supported.

## What the View shows

![Estela View inside dsh web showing the request timeline, event ledger, compaction marker, and Model saw inspector](../assets/dsh-plugin-overview-light.webp)

When you select the **Estela** tab on a conversation in `dsh web`, the View shows the workspace for that session — the same content the `estela` command line shows for the same log file:

- One row of session numbers above the timeline: duration, turns, requests, tokens, and list-price cost, plus compactions, subagents, and failed tool calls when the session has any. `dsh` already shows the session title, so the View does not repeat it.
- An **Export report** button that downloads one self-contained, always-redacted HTML report (`estela-report-<session>.html`) directly through your browser without writing files to disk. The downloaded file opens from `file://` with no server, preserves theme and language switches, timeline, ledger, Model saw, Compare, Bottlenecks, Find in session, and list-price cost, uses system fonts, and holds the originals of up to the first 2,000 events or 20 MB.
- A **Go to events** button (`⌘K` / `Ctrl+K`) that moves focus to the event ledger; the arrow keys then move between events.
- Timeline of requests, lanes, and compactions.
- [Bottlenecks](workspace.md#bottlenecks) in the timeline header. Rank tools, inspect failures and large outputs, or open the request with the highest list cost, token count, or duration. The panel follows live updates and scrolls inside the View.
- Event ledger (by turn or by agent).
- [Find in session](workspace.md#find-in-session) across the loaded events. Click the magnifying glass or press `/` with focus inside Estela. The shortcut leaves the dsh composer alone.
- Inspector with **Input**, **Output**, **Model saw** (the reconstructed context the model received), **Compare** (context diff between two requests of one lane, including events hidden by compaction), and **Raw**.

Missing data is never estimated or invented.

The View follows `dsh`'s appearance setting (light, dark, or system) and uses `dsh`'s fonts, background, text, and border colors, so it reads as part of `dsh web`. It also follows `dsh`'s language setting (Simplified Chinese for Chinese, English for every other language), updating live when you change them in `dsh`. Changing the language translates only the interface; session text stays in its original language.

Large sessions follow the same 12 MB view budget as the CLI: long text is shortened to fit, and selecting an event loads its full text. If the view still exceeds 12 MB even at the shortest text length, it still opens with a notice that the page may be slow, and selecting an event still loads its full text.

The plugin focuses on the active conversation: it does not include a session browser, cross-session comparison, or ATIF and OTLP exports. Use the `@rivus/estela` CLI for those. It also adds no separate time view: use `dsh`'s Trajectory view for first-token latency and decode time.

## A session must have started

In `dsh web`, a blank session (before a turn has started) shows no View tabs, so the **Estela** tab does not appear there. Start the session, or open a session that has already started in `dsh`'s session list, to see the Estela tab.

If a session has started but its log has not been written to disk yet, the View shows "This session has no log on disk yet." If a log cannot be read (missing, unreadable, unknown format generation, or over the 512 MB decompression limit) or a transport error occurs, the failure stays inside the Estela View with a "Try again" button while Chat, Trajectory, and `dsh web` keep working.

## Live follow and running sessions

The Estela View follows a running session automatically by default through `dsh`'s own live session stream, without adding extra ports, custom WebSockets, or idle polling. New turns, requests, tool calls, compactions, subagent lanes, and costs appear without reloading `dsh web`, while keeping your filter, layout, selection, inspector tab, and scroll position.

- Use the **Live** / **Paused** button in the ledger toolbar to pause updates or resume and catch up immediately.
- If a newly started session has not flushed its first log frames to disk yet, the View stays on "This session has no log on disk yet." and transitions automatically to the workspace as soon as the first durable events are written.

The plugin never mixes two states of a log: each update validates its file stamp before reading, and if an event can no longer be read back from the loaded snapshot because the log changed on disk, the View reloads the current log from disk instead of mixing old and new records. Up to three recently opened snapshots stay in memory inside the `dsh` process. If a tab stays open while other tabs open many snapshots, selecting an event in the older tab may fail; select "Try again" to reload the session.

## Redaction

Redaction is on by default. Home directory paths and the token patterns listed in [Privacy and redaction](privacy.md#what-redaction-covers) are replaced across the View and in error messages, the same way the `estela` dev server redacts them.

To inspect recorded session text unredacted, start `dsh` with `ESTELA_REDACT=0` in its environment. Exported HTML reports are always redacted, whatever `ESTELA_REDACT` says; session text and file contents remain in the report, so review it before sharing.

The plugin is read-only and writes nothing to disk: not to the session log, not to `dsh` files, not to Estela's session index, and not when exporting a report (the report is sent over `dsh`'s RPC channel and downloaded by the browser).

## Uninstall

Remove the plugin from the `web` profile:

```sh
dsh plugin --profile web remove @rivus/dsh-estela
```

If `dsh web` is running, the Estela tab disappears within a few seconds without restarting `dsh`, calls to the plugin channel are refused, and no plugin tab, channel, process, port, `web` profile dependency or bundle entry (`package.json` and bundle config), or installed directory in `node_modules` remains. If you previously granted a version exemption with `dsh plugin allow-version`, that exemption is stored separately in the profile (`compatibility.json`) and removing the plugin does not revoke it.

## Version range

`@rivus/dsh-estela` declares its supported DeepSeek Harness range in `engines.dsh` (`>=0.2.2-rc.5 <0.3.0-0`) and requires Node.js `>=24.9.0`. `dsh` checks `engines.dsh` with `includePrerelease: true` both on install and at profile startup, so prereleases within the upper bound (for example `0.2.3-alpha.2`) also satisfy the range.

If your `dsh` version is outside `engines.dsh`, see [Troubleshooting](troubleshooting.md#dsh-says-the-plugin-is-incompatible).
