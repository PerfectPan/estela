# The workspace

The workspace shows one session. From top to bottom: the session header, the timeline, the ledger (left), and the inspector (right). The local server and a [static report](exports.md#report) render the same workspace from the loaded view in your browser; in a static report, live follow and cross-session actions are omitted, and full details and original records are packed only up to the first 2,000 events or 20 MB.

![The workspace in the dark theme](../assets/workspace-dark.webp)

A large session loads with a progress bar (bytes read of the file size). To keep the page responsive, very long texts are shortened in the view; on the local server, selecting such an event loads its full text. A report lists every event. If its full record wasn't included, open the original session locally and select Raw. A notice says when this happened.

## Session header

The agent, working directory, start time, and title, then the session's numbers:

| Number | Meaning |
|---|---|
| duration | The recorded turn durations added up, or else the recorded request durations |
| turns | Prompts you typed on the main agent |
| requests | Request events |
| tokens in / out | Recorded input and output tokens added up over all requests, cache reads and writes included in "in" |
| compactions | Compaction events |
| subagents | Subagent lanes |
| failed tool calls | Tool results the log marks as errors |
| list cost | The [list cost](#cost) of the session |
| output speed (beta) | Output tokens per second over requests that record their own duration (shown only when recorded; see [Output speed](#output-speed-beta)) |

A number the agent cannot record shows "—" (see [Concepts](concepts.md#capabilities)); output speed is omitted when no request records both output tokens and its own duration.

## Compare sessions

To compare two runs of a task, select the first run in the session browser or open its workspace on the local server. Click **Compare sessions**. That run becomes A. Find B by title, first prompt, agent or working directory, then click a result or press Enter for the first available match. The picker lists sessions the server discovered. It disables unreadable sessions and the runs already selected.

Read **B − A** as the change from the first run to the second. For example, if the cache hit rate rose from 40% to 65%, the change is **+25 pp** (percentage points). **Swap A/B** reverses the difference. Use **Change A** or **Change B** to replace one run. **Open A** and **Open B** lead to the full workspaces. **Sessions** returns to the browser.

- **Session totals** cover the recorded events across all agents. Check the models and the capabilities unique to each side before drawing conclusions. A dash means unavailable. Partial figures show how many records contributed. Differences require complete figures on both sides and the same kind of duration. Both runs use the displayed LiteLLM price snapshot. If either has unpriced records, the [list cost](#cost) difference stays blank (—).
- **Main agent input by request** aligns calls by their order in each run, using the same scales. Hover a bar for its input tokens. An outline means the input count is missing. Dashed lines mark compactions. Long runs show the highest recorded value in each group. The numbers beside each chart are the actual first and last samples.
- **Individual request peaks** include subagents. Turn and session aggregates contribute to recorded usage and cost. They stay out of individual request counts, peaks, [output speed](#output-speed-beta) and the chart.
- **Tool calls** matches exact tool names across agents, most calls first. A tool present on just one side has dashes on the other. As in [Bottlenecks](#bottlenecks), failure rates use paired results, time sums positive call-to-result intervals and output counts visible UTF-8 bytes. A star marks shortened output and prevents a byte difference. The session failure count also includes errors without a matching call.

The link contains two opaque session IDs. Reloading it asks the same server for both snapshots, which it may have cached. Each loads separately and stays fixed while you compare. If one fails, retry or replace that side. If the connection drops, restart the server if needed and click **Reload**. A report and the dsh plugin show one session each. Use the inspector's [Compare](#compare) tab to compare requests within one lane there.

## Timeline

One row per lane: the main agent first, then each subagent. Each request is a bar whose height is its recorded input tokens, so the bars show the context growing and dropping (most agents report per model call, while Grok Build and Cline CLI report per turn and DimCode reports per settlement; see [Supported agents](supported-agents.md#known-limits)). A request without recorded usage is a hollow bar. Dots mark your prompts and tool calls, triangles mark failed tool calls, and a dashed vertical rule marks a compaction, labeled with the tokens before and after it when recorded.

Drag across the timeline to select a time range; the ledger then shows only the events in it, and the header states the range and event count. The two range handles also move with the arrow keys (Shift for larger steps), Home, and End. Drag the handle on the bottom edge of the timeline to expand or compact visible subagent lanes (double-click or press Enter on it to reset). Clicking a request bar, on the main lane or a subagent lane, selects that request. Shift-click on another bar of the selected request's lane picks it for [Compare](#compare); on another lane it selects that request instead.

## Bottlenecks

Click **Bottlenecks** in the timeline header. The panel covers the whole session across all agents, including collapsed turns and events hidden by compaction. The time range and ledger filters do not change the totals. Click the button again or press `Escape` in the panel to return to the timeline.

**Tool calls** starts with the most frequent tool. Click a numeric column heading to rank by that value and click again to reverse the order. The bar under each name compares that value with the largest one. A dash means unavailable.

- **Calls** includes calls still waiting for a result. **Paired** counts later results matched by call ID on the same lane. **Failed** shows the count and percentage of paired results marked as errors. For example, four calls with two results and one marked error show 50%. With no pairs the failure rate is unavailable. Unpaired results appear in a separate count and can explain a higher failure count in the session header. Repeated calls alone do not establish retries.
- **Timed** counts pairs with a positive interval between valid call and result timestamps. Total, average, and slowest use only these pairs. A reader can carry a previous timestamp forward when a record lacks one. Intervals can include waiting and overlap, so their sum can exceed the session duration.
- **Output** and **Largest** measure visible UTF-8 bytes of text or compact JSON for structured outputs. A fraction such as **2/3** means only two of three paired results recorded output. An empty string counts as zero bytes. A star means the view shortened at least one output for that tool. Sizes and ranking then reflect the capped view, even after the inspector loads a full event.

Click a tool name for its first call or **Slowest** for its longest timed call. Both open **Input**. Click a nonzero failure count or the largest output size to open the first failed result or largest visible result in **Output**. A jump expands the row's groups and clears filters or a range that exclude the event.

**Request peaks** shows the highest individual [list cost](#cost), input and output token counts, and recorded model duration, with the model when known. Click a peak to inspect its request. Each fraction counts requests with a usable value out of all individual requests. An unpriced request can still lead on tokens or duration. Turn and session totals (including per-turn agents such as Grok Build and Cline CLI) are excluded; DimCode settlements are individual request rows even though one settlement can cover several model calls. The panel updates during [live follow](#live-follow) and works offline in a [report](exports.md#report).

## Ledger

The ledger lists the events. The chips at the top show all events, only requests, only tools, or only failures. Two layouts:

- **Turns** groups events under one header per turn, with the turn's prompt, request count, duration, output speed (when recorded), and cost. A subagent's events sit behind one row at the tool call that started it; expand it to see them.
- **Agents** groups events under one header per lane, with that lane's cost.

"Dim events hidden from the model" greys out events a compaction removed. A compaction is its own row, with the tokens before and after it and how many events it removed. On live hosts (the local dev server and `@rivus/dsh-estela`), the **Live** / **Paused** button beside it controls [live follow](#live-follow); static reports omit it.

## Find in session

Press `/` outside a text field or click the magnifying glass above the ledger. In an embedded workspace, focus the workspace first. `Cmd+F` and `Ctrl+F` still belong to the browser.

Type a literal substring, such as `[error]` or a tool name. Search ignores case and counts each matching event once, in log order, even if the text occurs several times. It covers all turns and agents, including collapsed groups and events hidden from the model by compaction. It searches prompts, replies, reasoning unless marked redacted, tool names, arguments and outputs, compaction summaries, and recorded fields such as the model and stop reason.

- Typing updates the count without changing your selection. The **Matches** row on the timeline marks events with a recorded time. Nearby marks can overlap.
- Press `Enter` for the next match or `Shift+Enter` for the previous one, or use the arrow buttons. Navigation wraps at either end. A counter such as **2 / 5** shows your position, and a dot marks the current match on the timeline.
- A jump expands the groups that hide the event and clears the filter and time range if they exclude it. The ledger scrolls to the row. The inspector highlights the match in **Output** for a tool result and **Input** otherwise. A call and its result can count as two matches on the same row.
- Press `Escape` in the search bar to clear the query, close the bar and return focus to the ledger. The selected event stays open.

Search uses only the text in the loaded view. A notice appears if the view shortened any events. Omitted text stays outside the search even when the inspector loads a full event. Search does not read **Raw** or use the [session index](privacy.md#the-session-index). It works offline in a [report](exports.md#report). During [live follow](#live-follow), new matches update the count without jumping to them.

## Inspector

Selecting an event opens it in the inspector. On wide screens, drag the divider between the ledger and inspector to resize it (double-click or press Enter on the divider to reset). **Input**, **Output**, and **Raw** highlight JSON payloads and include a copy button for the full text. Its first line shows, for a request, the model, input and output tokens, duration, output speed (when recorded), finish reason, and cost; below it the cost split by token class (see [Cost](#cost)). The tabs:

| Tab | Shows |
|---|---|
| Input | The event's input fields, normalized across agents (for example a tool call's arguments) |
| Output | The event's output fields (for example a tool result's output) |
| Model saw | The context the model had at this event: the slots, the recorded token counts, and the events a compaction removed (see [Concepts](concepts.md#model-saw)) |
| Compare | The context of this request against another request of its lane (below) |
| Raw | The original log record the event came from. A report lists every event. If its full record wasn't included (past the first 2,000 events or 20 MB), open the original session locally and select Raw |

## Compare

Compare shows what changed in the model's context between two requests of the same lane. Select a request and open the Compare tab, or use "Compare with another request" in Model saw.

The other request is, in order: the one you picked, while it is still another request of the same lane; else the previous request on the lane; for the first request of a lane, the next one. Pick another with the "Compared with" list (every other request of the lane with its input tokens), the "Previous request" and "Before the last compaction" shortcuts (the latter appears when a compaction precedes the selected request), or Shift-click on another bar of the same lane on the timeline; the timeline then draws the compared request with a dashed ring. The comparison always runs from the earlier request to the later one, and marks the selected one.

The tab shows:

- the two requests' recorded input tokens and the difference, only when both are recorded;
- each compaction between them, with its tokens before and after, or "not recorded";
- per slot: for the system prompt "same" or "changed"; for the tools "same", the tool names added and removed, or "changed · tool names not recorded" when a definition has no name; for summary, messages, and this turn, how many events were added, removed, and kept, and a status change such as `empty → present`;
- the events that entered the context, and the events a compaction between the two requests hid (struck through), each selectable.

A slot that either request's log does not record is hatched, marked `unavailable`, and not compared. Slot changes are counts of events, not tokens: agents record one input-token total per request, not a size per slot, and Estela does not estimate one. For the same reason there is no chart of token composition by slot over time; the timeline's bar heights are the recorded totals.

## Cost

Estela shows the list price of the tokens each request recorded, at the [LiteLLM](https://github.com/BerriAI/litellm) model prices bundled with the CLI. A Codex request on the priority tier is priced at the tier's multiple of the list price (2), as Codex records it. It is not the amount billed: plans, discounts, and costs an agent logs itself are not applied.

Where it appears: the session total in the header (with the cache hit rate), per turn in the turn header, per lane in the Agents layout (a subagent's cost also counts in the turn that started it), and per request in the inspector with its input, cache-read, cache-write, and output shares and its cache hit rate. The session browser's preview shows the session total too, priced from the same request fields when the session list reads the session, so it matches the header. The tooltip and the inspector name the price snapshot, for example `LiteLLM 2026-11-02 · ff3983c`; a newer Estela can bundle newer prices, so the same session can show a different cost after an upgrade.

The rules:

- A request is priced when it records input and output tokens, names a model, and that model has a price. When an agent splits one request's usage by model, every part must meet the same rule.
- Otherwise the request is unpriced, with the first reason that applies: no usage recorded; input or output tokens not recorded; no model recorded; no price for the named model. It shows "Cost unavailable: `<reason>`", never $0 and never an estimate.
- A request that records 0 input and 0 output tokens costs $0, whatever its model.
- A turn, lane, or session total adds the priced requests and says how many it leaves out: "1 of 4 requests unpriced", or "$0.07 · 1 unpriced" where space is short. When nothing is priced it shows the reasons and their counts.
- The cache hit rate is cache-read tokens over input tokens, across the requests that record both.
- Amounts are US dollars: two decimals from a cent up, two significant digits below a cent, and `<$0.0001` below that.

A report shows the same costs. The ATIF export carries them in ATIF's own cost fields ([Export formats](../reference/export-formats.md#metrics-and-cost)).

## Output speed (Beta)

For agents that record per-request duration alongside output tokens (OpenCode, ZCode, Kilo CLI, GitHub Copilot CLI, DeepSeek Harness, and Qwen Code), Estela shows output speed in `tok/s` as a Beta metric:

- **Per request** (in the inspector): `outputTokens * 1000 / durationMs`, where `outputTokens` includes reasoning tokens when the model reports them.
- **Per turn and per session** (in the turn header, the session header, and the session browser's preview): `sum(outputTokens) * 1000 / sum(durationMs)` over the request-level records that carry both a valid output count and a positive duration. Requests missing either value, turn- or session-level usage records, and turn-duration markers (which include tool time) are excluded.

When no request in a turn or session pairs output tokens with its own duration, output speed is omitted rather than shown as 0 or estimated.

## Live follow

On the local dev server (and in `@rivus/dsh-estela`), an open workspace follows a running session by default so new turns, requests, tool calls, compactions, subagents, and cost updates appear without reloading the page.

- **Pause and resume:** Use the **Live** / **Paused** button in the ledger toolbar. Pausing stops refreshes and releases file watchers once no tab is following; clicking it again resumes watching and catches up on writes made while paused.
- **UI state and scroll preservation:** Live updates keep your active filter chip, layout (**Turns** or **Agents**), **Dim hidden** switch, collapsed or expanded groups, timeline brush range, selected event, inspector tab, and Compare pick. When following and pinned at the bottom of the ledger (and not inspecting an earlier event), new rows auto-tail into view; when scrolled up or inspecting an earlier row, scroll position does not jump.
- **Transient read errors:** If a background read hits a partial mid-write line or a temporary lock, the open workspace stays interactive on its last good snapshot and the **Live** button flags the error in its tooltip until a later read succeeds.

## Connection

If the local server stops while a page is open, the page says "Lost the connection to the Estela server" and offers Reload. A loaded workspace stays readable under that notice. Restart `estela` and reload.

## Theme and language

The theme follows your system's light or dark setting until you pick one; the choice is kept in the browser. The interface is in English or Simplified Chinese (Chinese when the browser's first language starts with `zh`), with a switch in the top bar. Session content is shown as recorded, never translated.
