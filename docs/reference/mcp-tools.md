# MCP tools reference

Audience: someone who writes an MCP client against `estela mcp`, or changes the tools. This page lists each tool's input schema and result fields as the code in `packages/server/src/agent-tools/` defines them (`inputs.ts`, `session-list.ts`, `trace-reads.ts`, `event-list.ts`, `event-read.ts`, `context-diff.ts`, `session-cost.ts`, `bounds.ts`, `register.ts`). How to set the server up is in the [MCP guide](../guide/mcp.md); what semver covers is in [Public interface](public-interface.md#mcp-tools).

## Conventions

- Every tool is read-only. Each input is a JSON object; an unknown property is an error.
- Each result is one compact JSON text of at most 40,000 characters.
- Times are ISO 8601 UTC strings. Paths show `~` for the home directory.
- A field that is absent was not recorded. In a session item with `summary: "pending"`, an absent count means it is not computed yet. A count is never 0 by default.
- `traceId` in a session tool is optional; left out, it names `current`, the session the server was started with (only `estela mcp <session>` and a dev server started with a session have one).
- Event and lane ids are returned as written only when they are 1 to 128 characters of letters, digits, `_`, `.`, `:`, `-` and redaction leaves them unchanged; any other id is returned as `@e<n>` (event, by position) or `@l<n>` (lane, by position), and every tool accepts that form back. A repeated id names the last event with it. A reference to an id that no event or lane has (`parentId`, `shadowedBy`, `recordedBy`, a lane's `parentId`) stays as recorded, unless it reads like an alias: then it is `@e?` or `@l?`, so that it cannot name another event. Neither form is ever read back as an event or as a lane.
- `cwd` is compared with the working directory as each session recorded it, before any redaction, so two directories that redact to the same text are told apart. `~` names the home the agent ran under or the home of the server's user. By the platform the server reads for: a POSIX path is compared as written, a Windows path without case and with `/` and `\` alike.
- `truncated` lists cut fields as paths (arrays of keys and indexes) from the object that carries it.

## Inputs

| Tool | Property | Type and range | Default |
|---|---|---|---|
| `estela_list_sessions` | `agent` | string, ≤ 64 characters, an agent id | all agents |
| | `project` | string, ≤ 500; part of the project name, ignoring case | |
| | `cwd` | string, ≤ 1000; an absolute path or one starting with `~`; that directory and those inside it | |
| | `since` | date `YYYY-MM-DD` (00:00 UTC) or date-time with `Z` or an offset; sessions active at or after it | |
| | `until` | same format; sessions that started at or before it (last activity when no start is recorded) | |
| | `hasCompaction`, `hasFailedTools` | boolean; `true`: at least one; `false`: the count is recorded and is 0 | |
| | `offset` | integer ≥ 0 | 0 |
| | `limit` | integer 1–50 | 20 |
| `estela_search_sessions` | `query` (required) | string, 1–200; matched in titles and the user's own prompts, ignoring case. The browser's event index is excluded | |
| | every `estela_list_sessions` property | | |
| `estela_session_summary` | `traceId` | string, 1–200 | `current` |
| `estela_list_turns` | `traceId`, `offset`, `limit` | `limit` integer 1–100 | `limit` 20 |
| `estela_list_requests` | `traceId`, `lane` (string ≤ 200, a lane id), `turn` (integer ≥ 0, a turn `index`), `offset`, `limit` | `limit` integer 1–200 | `limit` 50 |
| `estela_list_events` | `traceId`, `turn` (integer ≥ 0), `request` (string 1–200, a `request` event id), `lane` (string ≤ 200), `kind` (`user` \| `assistant` \| `reasoning` \| `tool_call` \| `tool_result` \| `request` \| `system` \| `compaction` \| `hook` \| `unknown`), `offset`, `limit` | `limit` integer 1–200 | `limit` 50 |
| `estela_get_event` | `traceId`, `eventId` (required, string 1–200), `maxChars` (integer 256–20000), `original` (boolean) | | `maxChars` 2000, `original` false |
| `estela_reconstruct` | `traceId`, `eventId` (required, string 1–200) | | |
| `estela_diff_context` | `traceId`, `beforeEventId` (required, string 1–200), `afterEventId` (required, string 1–200, same lane; either order accepted) | | |
| `estela_session_cost` | `traceId`, `groupBy` (`summary` \| `turn` \| `request`), `lane` (string ≤ 200), `turn` (integer ≥ 0), `offset`, `limit` | `limit` integer 1–200 | `groupBy` `summary`, `limit` 50 |

`hasCompaction` and `hasFailedTools` never match a session whose agent does not record the count. When matching sessions are not counted yet, the tool asks for their counts first and waits up to 5 seconds; sessions still not counted are left out and counted in `unsummarized`.

## Results

### `estela_list_sessions`, `estela_search_sessions`

`{ sessions, total, offset, nextOffset?, unsummarized?, agents, pricesVersion }`

| Field | Meaning |
|---|---|
| `sessions` | the session items of this page, newest activity first |
| `total` | sessions that match, over every page |
| `nextOffset` | present when more sessions match; pass it as `offset` |
| `unsummarized` | sessions left out because their counts were still being computed (flag filters only) |
| `agents` | `[{ id, sessions }]`: every agent the server reads, with its session count |
| `pricesVersion` | the price snapshot every session item's `costUsd` is priced at |

A session item: `traceId`, `agent`, `title?`, `project?`, `cwd?`, `startedAt?`, `lastActiveAt`, `sizeBytes`, `firstPrompt?`, `summary`, the counts `turns?`, `requests?`, `inputTokens?`, `outputTokens?`, `durationMs?`, `compactions?`, `subagents?`, `failedTools?`, `costUsd?`, `unpricedRequests?`, `error?` (`{ reason, file?, line? }`), and `truncated?`. `summary` is `ready`, `pending` (counts not computed yet), or `failed` (the session could not be read; see `error`). `costUsd` is the list price of the session's priced requests at `pricesVersion`, and is absent when none is priced or the summary is not `ready` (never 0 for unknown); `unpricedRequests` is the number of requests the cost leaves out (no usage, no model, or no price), and is absent while the summary is `pending` or `failed` or when the reader gives no request usage to price (0 when every request is priced or the session has none). `sizeBytes` is the size of the session's file, and 0 for a database session (OpenCode, DimCode, Goose, Kilo CLI, or ZCode, whose database file holds other sessions too) or a session whose file could not be read.

### `estela_session_summary`

`{ traceId, agent, agentVersion?, title?, cwd?, startedAt?, endedAt?, events, skippedRecords, capabilities, numbers, unavailable, lanes, laneCount, truncated? }`

| Field | Meaning |
|---|---|
| `events` | events read from the log |
| `skippedRecords` | log records that became no event |
| `capabilities` | what this agent's log can record ([Concepts](../guide/concepts.md#capabilities)) |
| `numbers` | the recorded counts among `turns`, `requests`, `inputTokens`, `outputTokens`, `durationMs`, `compactions`, `subagents`, `failedTools` |
| `unavailable` | the counts of that list this session's log does not record |
| `lanes` | at most 50 lanes: `{ id, parentId?, title?, depth, spawnEventId?, unavailable?, requests, failedTools, compactions }`; `depth` is 0 for the main lane, 1 for a subagent it started, and one more for each level of nesting; `spawnEventId` is the event that started the subagent; `unavailable` is `true` when the session records the subagent but its own log is missing or could not be read |
| `laneCount` | lanes in the session |

### `estela_list_turns`

`{ traceId, total, offset, nextOffset?, turns }`. A turn: `index`, `promptEventId?` (absent for events before the first prompt), `prompt?`, `start`, `end`, `firstEventId`, `lastEventId`, `events`, `requests`, `inputTokens?`, `outputTokens?`, `durationMs?`, `failedTools`, `failedToolEventIds` (at most 20), `compactionEventIds` (at most 20), `truncated?`.

### `estela_list_requests`

`{ traceId, total, offset, nextOffset?, requests }`. A request: `id` (the `request` event; pass it to `estela_reconstruct`), `ts`, `lane`, `turn?`, `model?`, `inputTokens?`, `outputTokens?`, `durationMs?`, `finishReason?`, `granularity?` (`turn` or `session` when the usage covers more than one model call), `eventIds` (the replies and tool calls it produced, at most 20), `eventCount`, `truncated?`.

### `estela_list_events`

`{ traceId, total, offset, nextOffset?, events }`. Events in trace order matching every provided filter (`turn`, `request`, `lane`, `kind`). An item: `id`, `seq`, `ts`, `kind`, `lane`, `turn?`, `requestId?`, `shadowedBy?`, plus kind-specific summary fields (`text?` on `user`/`assistant`/`reasoning`/`system`; `redacted?` (`true`) on `reasoning`; `name?` and `callId?` on `tool_call`/`tool_result`; `isError?` (`true`) and `exitCode?` on `tool_result`; `model?`, `finishReason?`, `inputTokens?`, `outputTokens?`, `durationMs?` on `request`; `trigger?` (`auto` or `manual`), `preTokens?`, `postTokens?` on `compaction`; `subtype?` on `system`/`hook`/`unknown`; `name?` and `exitCode?` on `hook`) and `truncated?`.

### `estela_get_event`

`{ traceId, maxChars, event }`. `maxChars` is the cap actually used. The event: `id`, `seq`, `ts`, `kind`, `lane`, `parentId?`, `requestId?`, `shadowedBy?` (the compaction that removed it from the model's context), `source` (`{ file, line }`), `payload`, `original?` (the parsed log record, with `original: true`), `originalUnavailable?` (with `original: true`, why the record could not be read back), `truncated?`, `omitted?` (`original` and/or `payload`, left out to fit the bound; an omitted `payload` is returned as `{}`).

### `estela_reconstruct`

`{ traceId, eventId, completeness, unavailable, slots, tokens, visibleIds, visibleCount, removedIds, removedCount, truncated? }`

| Field | Meaning |
|---|---|
| `completeness` | `full`, or `partial` when a slot is unavailable |
| `unavailable` | the slot names the log does not record |
| `slots` | `{ name, status, eventIds, eventCount, recordedBy? }` for `system`, `tools`, `summary`, `messages`, `currentTurn`; `status` is `present`, `empty`, or `unavailable`; `recordedBy` is the prompt snapshot that recorded the system prompt or tools |
| `tokens` | the recorded counts with the slots each covers: `{ slots, tokens, from }`, where `from` is `request.inputTokens` or `compaction.postTokens` |
| `visibleIds`, `visibleCount` | the last ids the model saw (nearest the event) and their total |
| `removedIds`, `removedCount` | the last ids a compaction before the event removed, and their total |

### `estela_diff_context`

`{ traceId, lane, beforeId, afterId, compactionIds, compactionCount, entered, enteredCount, left, leftCount, compacted, compactedCount, slots, system, tools, inputTokens, truncated? }`

| Field | Meaning |
|---|---|
| `beforeId`, `afterId` | the earlier and later event ids in trace order, whatever order the inputs were passed in |
| `compactionIds`, `compactionCount` | compactions on `lane` between `beforeId` and `afterId` (inclusive of `afterId`) |
| `entered`, `enteredCount` | events in a slot at `afterId` that were in no slot at `beforeId` |
| `left`, `leftCount` | events in a slot at `beforeId` that are in no slot at `afterId` |
| `compacted`, `compactedCount` | events hidden by compactions between `beforeId` and `afterId` |
| `slots` | per-slot `{ name, change, before, after }`, where `change` is `unavailable` or `compared` and `before`/`after` are slot statuses (`present`, `empty`, or `unavailable`); when `change` is `compared`, adds `added`, `addedCount`, `removed`, `removedCount`, and `unchangedCount` |
| `system` | `{ change }` (`unavailable`, `same`, or `changed`) |
| `tools` | `{ change }` (`unavailable`, `same`, or `changed`, with `added`/`addedCount` and `removed`/`removedCount` when definitions carry names) |
| `inputTokens` | `{ before?, after?, delta? }` from recorded `request.inputTokens` only |

### `estela_session_cost`

`{ traceId, pricesVersion, total, lanes, laneCount, turns?, turnTotal?, requests?, requestTotal?, offset?, nextOffset?, truncated? }`

| Field | Meaning |
|---|---|
| `pricesVersion` | the bundled LiteLLM price snapshot version |
| `total` | session list-price `CostSummary`: `{ requests, priced, unpricedRequests, costUsd?, unpricedByReason?, unpricedModels?, shares?, cacheHitRate? }`; `costUsd` is absent when `priced` is 0 (`0` when recorded tokens are 0); `unpricedByReason` holds non-zero counts keyed by `no-usage`, `incomplete-usage`, `no-model`, or `no-price` (absent when `unpricedRequests` is 0); `unpricedModels` lists up to 20 distinct unlisted model ids (absent when none); `shares` is `{ input, cacheRead, cacheWrite, output }` in USD when every priced request has shares; `cacheHitRate` is cache reads over input tokens across requests recording both |
| `lanes`, `laneCount` | per-lane `{ id, title?, ...CostSummary }` for lanes with requests (or the requested `lane`, even with 0 requests), at most 50 lanes |
| `turns`, `turnTotal` | with `groupBy: "turn"`, paginated `{ index, promptEventId?, prompt?, ...CostSummary, truncated? }` (with `offset` and `nextOffset?`); when `lane` is given, only turns with requests on that lane are included and each turn sums only that lane's requests |
| `requests`, `requestTotal` | with `groupBy: "request"`, paginated `{ id, ts, lane, turn?, model?, status, costUsd?, shares?, unpricedReason?, unpricedModels?, truncated? }` (with `offset` and `nextOffset?`); `status` is `priced` (`costUsd` and optional `shares`) or `unpriced` (`unpricedReason` among `no-usage`, `incomplete-usage`, `no-model`, `no-price`, and optional `unpricedModels`) |

## Bounds

| Bound | Value |
|---|---|
| Result size | 40,000 characters of JSON |
| List pages | `limit` items at most; a page ends early when the next item would pass the size bound, and `nextOffset` is set |
| Titles and project names in lists and the summary | 200 characters |
| Prompts, event list `text`, error reasons, paths | 300 characters |
| Other recorded strings in lists and the summary | 128 characters |
| Id lists and `unpricedModels` lists inside an item | 20 entries |
| Lanes in `estela_session_summary` and `estela_session_cost` | 50 |
| `estela_get_event` strings | `maxChars`; if the result is still too large, `maxChars` is lowered in steps of 0.75 down to 256, then `original` and then `payload` are left out |
| `estela_reconstruct` and `estela_diff_context` id and tool-name lists | the last 100 entries of each list, halved further while the result is over the bound |

Every recorded string is redacted before a tool cuts it, whatever `ESTELA_REDACT` says, so a tool's own cut never leaves part of a home path behind. A session title and a first prompt reach the tools already cut (a title at 80 characters, a first prompt at 500) before redaction; redaction also replaces a home path such a cut left partial at their end with `~`, in every spelling it knows ([Privacy](../guide/privacy.md)).

## Errors

A failed call is an MCP error result (`isError: true`). DevFrame, the server framework, puts its own prefix in front of Estela's message, so the text a client receives reads:

```text
Error invoking "estela_list_sessions": Error: estela_list_sessions: limit: expected an integer from 1 to 50
```

Estela's part of the message:

| Cause | Message |
|---|---|
| invalid input | `estela_<tool>: <field>: <what it expects>`, or `estela_<tool>: unknown argument "<key>"` |
| unknown agent | `unknown agent "<id>"; this server reads <ids>` |
| unknown trace id | `unknown trace id: <id>; estela_list_sessions lists the trace ids, and "current" exists only when the server was started with a session` |
| unknown event | `no event <id> in <traceId>` |
| non-request event (`estela_list_events` `request`) | `event <id> is not a request in <traceId>; estela_list_requests lists the requests` |
| different lanes (`estela_diff_context`) | `events <before> and <after> are on different lanes (<lane1> and <lane2>); estela_diff_context compares two events on one lane` |
| unknown lane | `no lane <id> in <traceId>; estela_session_summary lists the lanes` |
| a session that does not load | the load error |

Every message is redacted.
