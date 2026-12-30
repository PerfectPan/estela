# Getting started

## Run it

Estela needs Node.js 24 or later and runs on macOS, Linux, and Windows. Run it without installing (or with `pnpm dlx`, `yarn dlx`, or `bunx`):

```sh
npx @rivus/estela
```

Or install the `estela` command once (or globally with `pnpm add -g`, `yarn global add`, or `bun add -g`):

```sh
npm install -g @rivus/estela
estela
```

The command reads the session folders of every supported agent (an agent with none shows the folders it checked), starts a local server, and opens your browser. The server listens on `localhost:7392`, or on the next free port when 7392 is taken. The opened URL carries a one-time code that lets that browser in; another browser has to enter the code the terminal prints. When the output is not a terminal, the progress is plain lines like these:

```text
estela 1.0.0
Claude Code: 12/12 files read
Codex: 0 files, checked ~/.codex/sessions, ~/.codex/archived_sessions
...
Ready: http://localhost:7392/__estela/#/
```

Stop the server with Ctrl-C. Useful options:

| Option | Effect |
|---|---|
| `--no-open` | Print the URL instead of opening a browser |
| `--port <n>` | Listen on that port; `--port 0` picks any free port |
| `--host <host>` | Bind another address than `localhost` (see [Privacy](privacy.md) before you do) |
| `--no-content-index` | Limit session browser search to titles and your own prompts. Skip indexing event text |
| `--no-index` | Do not read or write the [session index](privacy.md#the-session-index) |

`estela --help` and `estela <command> --help` list every argument and option. The full list is in [Public interface](../reference/public-interface.md#command-line).

## The first screen: the session browser

Without a session argument, Estela opens the session browser. It lists every session it found for the [supported agents](supported-agents.md), newest activity first and grouped by day.

- The left rail lists each agent with its session count, and the folder it checked when it found none. Below it are the projects (the last folder of each session's working directory) and the "Show only" flags: has compaction, has subagents, has failed tools.
- Each row shows the agent, title, project, turns, requests, tokens, duration, and last activity, with marks for compaction, subagents, and failed tool calls.
- The search box looks for a literal substring, ignoring case, in titles, your own prompts, agent replies, recorded reasoning and tool results. Try a short error message from a test run. Quotes and search operators count as text.
- Select a row to preview the session's numbers, context size and first prompt. A content match replaces the prompt with a highlighted excerpt from the first matching event. Press Enter, double-click the row or choose **Open matching event** to select it in the [workspace](workspace.md). A tool result opens **Output** on its call's row. A title or prompt match alone opens the session as usual.
- To check a retry against the original run, select the original, click **[Compare sessions](workspace.md#compare-sessions)** in the preview and choose the retry.

The first search reads uncached sessions in batches, newest first. Keep the search open while results arrive. Clearing the box stops further batches. The [session index](privacy.md#the-session-index) keeps up to 256 events, 8 KiB per event and 32 KiB per session. The browser counts sessions it skipped, including files over 32 MiB. These three searches have different scopes: the session browser reads the [session index](privacy.md#the-session-index) (titles, prompts, and indexed excerpts); `--no-index` keeps cross-session search to titles and first prompts in memory; and pressing `/` inside an open session [searches the loaded view](workspace.md#find-in-session), which may be shortened (the workspace flags shortened events). Restart Estela to pick up changed logs in session-browser search. In the open session, turn on Live to follow new events, then press `/` to search the loaded view.

The numbers fill in while Estela reads the sessions in the background, newest first; the list says how many it is still reading. On the next start they come from the [session index](privacy.md#the-session-index) at once.

A file Estela cannot read is still listed, marked "Could not read", with the file, line, and reason (see [Troubleshooting](troubleshooting.md#a-session-says-could-not-read)).

## Open one session

Give a session path to open its workspace directly:

```sh
estela ~/.claude/projects/my-app/0f8c2f1e-....jsonl
estela ~/.local/share/opencode/opencode.db#ses_123abc
```

The argument is a session file, a `path#sessionId` for a file or database that holds several sessions (OpenCode, DimCode, Goose, Kilo CLI, and ZCode always), or a canonical Estela JSON trace. Estela loads it before the server starts and exits with status 1 and the reason if no agent reader accepts it. `ESTELA_PATH` sets the same argument from the environment.

## Pick a session in the terminal

```sh
estela --pick
```

`--pick` shows a searchable list of sessions in the terminal. Type part of a title to filter it, and press Enter to open that session in the browser. It needs an interactive terminal and cannot be combined with a session path; either mistake exits with status 1.

## Next

- [Concepts](concepts.md) explains the words the workspace uses.
- [The workspace](workspace.md) explains each panel and number.
