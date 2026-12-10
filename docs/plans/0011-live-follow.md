# Live follow of a running session

- Status: active
- Owner: PerfectPan
- Last updated: 2026-12-10
- Issue / PR: https://github.com/PerfectPan/estela/issues/104 (incremental kit follow-up: https://github.com/PerfectPan/agent-kit/issues/404)

## 1. Background and goals

### 1.1 Current behavior and constraints

- **Snapshot-only loading**: `TraceStore` (`packages/rpc/src/trace-store.ts`) loads a session once through `@rivus/agent-kit`'s `loadTranscript` (`packages/server/src/sessions/load-session.ts`), strips originals, caches up to 3 `TraceEntry` snapshots in `TraceCache` (`packages/rpc/src/trace-cache.ts`), and builds one `FittedView` (12 MB budget) per entry. On the dev server `session.key` is the opaque `traceId` (path hash, plus `#sessionId` for database agents), so an already-cached trace is never reloaded when files change on disk.
- **Two-layer incremental strategy (`PerfectPan/agent-kit#404`)**:
  - **Wire & client layer (this plan)**: Estela ships an incremental `append` / `reset` delta protocol on the wire and in the workspace right away. Steady-state tail appends ship only the newly appended view events (a few KB instead of re-sending and re-parsing an 8–12 MB view); compactions, in-place rewrites, 12 MB budget cap step-downs, or oversized bursts fall back cleanly to `reset` (`get-trace-view`).
  - **Parser layer (deferred to `PerfectPan/agent-kit#404`)**: Until `@rivus/agent-kit` exposes cursor-based incremental reading, `TraceStore.refresh` re-reads via `loadTranscript` and computes the `append` vs `reset` delta by verifying prefix equality against the previous view. Because the wire and UI contracts are already incremental, adopting `agent-kit#404` later replaces only the read call inside `TraceStore.refresh` with zero protocol or UI churn.
- **DevFrame streaming rule**: `AGENTS.md` currently restricts DevFrame streaming to `load-progress` only. Issue #104 explicitly approves lifting that restriction for session follow.
- **Workspace non-reactivity**: `apps/web/src/workspace/workspace.tsx` renders `<Match when={ready()} keyed>`, and `createWorkspaceState(session)` (`workspace-state.ts`) computes `model`, `timeline`, `cost`, `turnCosts`, and `failures` once at mount. Replacing the session today would remount `SessionView` and lose filters, layout, collapse/expansion state, timeline brush, selection, inspector tab, and scroll position.
- **Layer boundaries**: `packages/rpc` must not import `node:*` outside tests (`scripts/check-browser-bundle.mjs` and oxlint enforce this). File watching belongs in `packages/server`, injected into `packages/rpc`.
- **DeepSeek Harness plugin (`@rivus/dsh-estela`)**: In `dsh web` (`@deepseek-ai/dsh@0.2.2-rc.5`), custom channels on `ctx.connection.rpc` only support unary HTTP POST (`rpc.call`; `rpc.open` is `undefined` in browsers). However, dsh's multiplexed WebSocket stream (`/api/remote.mux`) is exposed to client plugins through `@deepseek-ai/dsh-api-session-controller`'s `ctx.sessions.binding(sessionId)`, which provides `binding.eventSource` (synchronous `ObservableSnapshot<SessionEventWindow>` distinguishing durable `type: 'event'` entries and `settle-assistant` from transient streaming chunks) and `binding.session` (`running`, `openState`). Host-side `dsh-session-persistence-jsonl` buffers routed `session/event` writes for up to `LIVE_WRITE_BATCH_MAX_DELAY_MS = 200` ms before flushing to disk (flushing immediately on `session/flush` at turn boundaries). The plugin must keep zero runtime `dependencies`, register no HTTP/WS route of its own, write nothing to disk, keep `dist/host.mjs` free of DevFrame/`node:sqlite`, keep `dist/client.js` within its gzip budget, and never let an exception reach dsh.

### 1.2 Problem

Inspecting a running agent session in the standalone dev server or in `dsh web`'s Estela View shows only the snapshot captured when the workspace opened. Users must manually reload the page or re-open the tab to see new turns, requests, tool calls, compactions, subagent lanes, or cost updates, losing their scroll position and inspection context. Re-transferring an entire 8–12 MB view on every tool call would also cause browser GC and `JSON.parse` jitter on large active sessions.

### 1.3 Goals and acceptance criteria

- **LF-AC1 (Live workspace updates without reload)**: An open workspace on the dev server displays newly written turns, requests, tool calls, compactions, subagent lanes, and updated header metrics/cost without reloading the page.
- **LF-AC2 (Incremental wire updates with exact fallback)**: Steady-state tail appends ship only the new view events and updated trace-level metadata (`kind: 'append'`, bounded to `512 KB` per frame) and produce a client `Trace` identical to `get-trace-view`; compactions modifying prior events, rewrites, 12 MB budget cap step-downs, missed revisions, or bursts exceeding `512 KB` fall back cleanly to `kind: 'reset'` (`get-trace-view`).
- **LF-AC3 (On by default with Pause/Live toggle)**: Follow starts ON by default on live hosts (standalone dev server and `@rivus/dsh-estela`), with an accessible toggle in the workspace to pause and resume. Static `file://` reports show no follow control and start no background activity. Pausing stops refreshes and releases server watchers once no follower remains.
- **LF-AC4 (UI state and scroll preservation)**: Live updates preserve filter chip, layout (`Turns`/`Agents`), `Dim hidden`, collapsed/expanded groups, timeline brush range, selected event/row, inspector tab, and compare target. When following and pinned at the bottom of the ledger, new rows auto-tail into view; when scrolled up or inspecting an earlier row, scroll position does not jump.
- **LF-AC5 (All agent storage shapes)**: Works for append-only JSONL, atomic rename rewrites, compressed zstd logs, SQLite WAL database agents (`opencode`, `zcode`, `dim`, `goose`, `kilo`), and subagent files appearing mid-session.
- **LF-AC6 (Adaptive throttling and single-flight)**: Re-reads for one trace never overlap and are throttled relative to the previous read duration after a burst debounce, keeping CPU overhead bounded on large logs.
- **LF-AC7 (Transient error resilience)**: Mid-write partial lines, temporary rename gaps, or SQLite busy errors during a background re-read never replace the open workspace with `ErrorPanel`; the last good view stays interactive, a non-blocking status appears on the follow control, and follow recovers automatically when a later read succeeds.
- **LF-AC8 (`@rivus/dsh-estela` live follow)**: In `dsh web`, Estela View follows the active session via `ctx.sessions.binding(sessionId)` without custom WebSockets, idle polling, or blocking dsh's event loop (re-reads and delta computation stay inside the `worker_threads` worker), including detecting subagent log changes, transferring incremental deltas when the prefix is unchanged, and transitioning automatically from "no log on disk yet" (`NoLogError`) to the live workspace once the first durable frame flushes.
- **LF-AC9 (Clean teardown)**: Closing a tab, navigating away, pausing follow, calling `server.close()`, or disposing the dsh plugin closes all `fs.watch` handles, timers, DevFrame streams, and `ctx.sessions` subscriptions.

### 1.4 Non-goals

- Cursor-based incremental parsing inside `@rivus/agent-kit` (tracked separately in https://github.com/PerfectPan/agent-kit/issues/404; `TraceStore.refresh` is structured so adopting it later requires no wire or UI change).
- Streaming transient in-memory assistant token chunks before they are written to the session log.
- Live follow in static `file://` reports, `dsh` Desktop/TUI profiles (#198), or MCP push notifications (MCP tools remain request/response; when a browser is following, subsequent MCP calls naturally see the refreshed `TraceStore` cache).
- Live streaming of all unopened sessions in the session browser beyond the existing `SessionCatalog` push.
- Cross-session full-text content search (#105, separate plan).

## 2. Outline

### 2.1 Design principles

- **Delta on tail append, exact reset on everything else**: Compare the already-redacted, already-aliased, already-capped `prevView` against `nextView`. Emit `kind: 'append'` only when `nextView` extends `prevView` strictly at the tail under the exact same `maxString`, `withinBudget`, `sourceFiles` prefix, and event prefix; emit `kind: 'reset'` for every other change.
- **Bounded stream frames**: Cap `append` payloads at `MAX_DELTA_BYTES = 512 * 1024` (512 KB); larger bursts downgrade to `kind: 'reset'` so the browser pulls via `get-trace-view` with natural backpressure.
- **Atomic cache replacement**: Never evict, mutate, or abort a pinned `TraceEntry` during a live reload; swap the cache entry only after the replacement trace is loaded, stamped, and ready.
- **One reactive workspace**: Make `SessionView` and `createWorkspaceState` reactive over `() => LoadedSession` so standalone SPA, static reports, and `<estela-workspace>` share one update path.
- **Honest layer boundaries**: Keep `node:fs` watching strictly inside `packages/server`; inject a small Node-free `TraceFollowSource` interface into `packages/rpc`.

### 2.2 Boundaries and responsibilities

| Package | Owns for live follow | Does not own |
| --- | --- | --- |
| `packages/rpc` | `trace-delta.ts` (`diffTraceView`, `applyTraceDelta`, `MAX_DELTA_BYTES`, `TraceViewAppend`), `TraceStore.refresh` (atomic reload, per-key `revision`, `readMs`, `watchedFiles`, delta calculation), pin-safe `TraceCache.add`, `TraceFollowSource` interface, `follow-trace` action RPC + `trace-follow` streaming channel | `node:fs` watchers or OS timers for file watching |
| `packages/server` | `SessionWatcher` (`node:fs` `watch` over parent dirs, known subagent dirs, WAL sidecars, debounce, adaptive throttle, single-flight, `EMFILE`/`ENOSPC` stat-poll fallback, `close()` teardown), wired in `createEstelaServer` | UI follow state or dsh-specific subscriptions |
| `apps/web` | Reactive `createWorkspaceState(() => LoadedSession)`, non-keyed `SessionView`, `createSessionLoad` follow lifecycle (applying `append` deltas directly when `baseRevision === currentRevision`, pulling `get-trace-view` on `reset` or revision gap), `Ledger` auto-tail / no-jump scroll behavior, `Inspector` revision-safe event cache, `LedgerToolbar` Live/Pause control + i18n (`en`, `zh-CN`), `WorkspaceSource.subscribe` in `embed/` | File watching or dsh APIs |
| `apps/dsh-plugin` | `client/follow.ts` subscribing to `ctx.sessions.binding(sessionId)` (`eventSource` + `session`) with flush-window debounce & adaptive throttle, `host/sessions.ts` composite stamp covering subagent files, delta-capable `trace/view` refresh path in the worker, `dsh.client.inject` adding `@deepseek-ai/dsh-api-session-controller` | DevFrame streaming or custom WebSocket routes |

```mermaid
flowchart LR
  subgraph Standalone["Standalone dev server"]
    FS["Session files / WAL / subagents"] -->|"fs.watch + throttle"| SW["SessionWatcher (packages/server)"]
    SW -->|"store.refresh(traceId)"| TS["TraceStore + trace-delta (packages/rpc)"]
    TS -->|"append (<=512KB) or reset"| DF["DevFrame trace-follow stream"]
    DF -->|"append delta"| WEB["createSessionLoad (apps/web)"]
    DF -.->|"reset / revision gap"| WEB
    WEB -.->|"get-trace-view (reset only)"| TS
  end

  subgraph Dsh["dsh web (@rivus/dsh-estela)"]
    MUX["dsh /api/remote.mux WS"] --> SESS["ctx.sessions.binding(id)"]
    SESS -->|"eventSource / session"| DFOL["client/follow.ts"]
    DFOL -->|"WorkspaceSource.subscribe"| EMB["estela-workspace (apps/web/embed)"]
    EMB -->|"session/open + trace/delta or trace/view"| WRK["WorkerStore (worker_threads)"]
  end
```

### 2.3 Main path

1. **Standalone dev server**:
   - Workspace opens `#/s/<traceId>` → runs existing `load-trace` + `load-progress` + `get-trace-view` (which now includes `revision`) → renders `SessionView` with follow enabled by default.
   - `createSessionLoad` calls `follow-trace({ traceId })` and subscribes to `trace-follow` with the returned `followId`.
   - `SessionWatcher` attaches `fs.watch` to the parent directory of `target.path` and to every directory containing a loaded source file (`watchedFiles`).
   - When the agent writes to the session file, a SQLite `-wal` sidecar, or a subagent file, `SessionWatcher` debounces (`250 ms`), waits out any remaining adaptive cooldown (`max(500 ms, min(15_000 ms, ceil(lastReadMs * 4)))`), and invokes `store.refresh(traceId)`.
   - `TraceStore.refresh` reloads via `loadSession`, builds `nextView` and `nextSummary`, diffs against `prevView` via `diffTraceView`, atomically swaps the `TraceEntry` in `TraceCache` when changed, updates watched directories if new subagent files appeared, and returns `{ kind: 'unchanged' | 'append' | 'reset', ... }`.
   - On `'unchanged'` (e.g. another session wrote to a shared SQLite database's `-wal`), `SessionWatcher` updates `lastReadMs` and emits nothing.
   - On `'append'`, `trace-follow` emits `{ kind: 'append', updatedAt, delta }`. The browser verifies `delta.baseRevision === currentRevision`, applies `applyTraceDelta(prev, delta)` in place without an extra RPC, and updates the `session` signal.
   - On `'reset'` (or if the browser sees `delta.baseRevision !== currentRevision`), the browser runs a single-flight `get-trace-view({ traceId })` pull and replaces `session` reactively.
   - `SessionView` recomputes memos reactively, preserves selection/filters/collapse/brush/scroll, and auto-tails only if the ledger was pinned at the bottom.
2. **DeepSeek Harness plugin (`@rivus/dsh-estela`)**:
   - `EstelaView` builds `WorkspaceSource` with `open`, `event`, and `subscribe(onUpdate)`.
   - `subscribe` looks up `ctx.sessions?.binding(sessionId)`. When `binding.eventSource` publishes a durable change (`append` containing `type: 'event'`, `settle-assistant`, or `replace`) or `binding.session` transitions `running`, it schedules a coalesced `onUpdate()` after `DSH_FLUSH_SETTLE_MS = 260 ms` (just past dsh's `200 ms` `LIVE_WRITE_BATCH_MAX_DELAY_MS`) and the adaptive `lastOpenMs * 4` cooldown.
   - On refresh, the client calls `session/open`: if the returned `traceId` equals the currently displayed `traceId`, it skips `trace/view` (scheduling one trailing `400 ms` retry right after a durable event in case disk flush lagged); if `traceId` changed, the worker computes `diffTraceView` against the prior cached `traceId` and returns a compact `append` delta (or full `TraceViewResult` on reset/eviction) over the existing gzip-base64 codec.
   - If the session initially opened in `NoLogError` ("no log on disk yet"), `subscribe` stays active and automatically triggers a retry once the first durable event arrives.

### 2.4 Design decisions

- **D1: Wire-level `append` delta (<=512 KB) with exact `reset` fallback vs always pulling `get-trace-view`**
  - *Alternative*: Emit only `{ revision }` on `trace-follow` and always re-download the entire `get-trace-view` snapshot.
  - *Choice*: Compute `diffTraceView` in `packages/rpc/src/trace-delta.ts`. Push `kind: 'append'` deltas (up to `512 KB`) over `trace-follow`; fall back to `kind: 'reset'` (client pulls `get-trace-view`) on compaction/rewrite/cap-step-down/oversized burst/missed revision.
  - *Why*: Eliminates 8–12 MB repeated transfers and main-thread `JSON.parse` GC spikes during active sessions, guarantees exact equivalence with `get-trace-view`, and establishes the exact incremental contract that `PerfectPan/agent-kit#404` will plug into later with zero wire or UI changes.
- **D2: Parent-directory `fs.watch` + subagent directories + stat-poll fallback vs watching the file path alone**
  - *Choice*: Watch `dirname(target.path)` (filtering to `basename`, `${basename}-wal`, `${basename}-shm`, and sibling/child subagent entries), watch every distinct parent directory of `watchedFiles` plus `<session-stem>/subagents/` when present, and fall back to `3_000 ms` stat polling only if `fs.watch` throws (`EMFILE`, `ENOSPC`, or platform failure).
  - *Why*: Atomic rename rewrites (Gemini CLI `.json`) replace the inode and break file-only watches; SQLite WAL agents (`opencode`, `zcode`, `dim`, `goose`, `kilo`) write to `-wal` without moving `.db` mtime; subagent logs appear mid-session.
- **D3: Adaptive throttle constants**
  - *Choice*: `DEBOUNCE_MS = 250`, `MIN_COOLDOWN_MS = 500`, `THROTTLE_FACTOR = 4`, `MAX_COOLDOWN_MS = 15_000`: next refresh waits at least `max(MIN_COOLDOWN_MS, min(MAX_COOLDOWN_MS, ceil(lastReadMs * THROTTLE_FACTOR)))` after the previous read completed.
  - *Why*: Small logs (`10–50 ms` read) update within ~0.5 s; a 100 MB log (`~800 ms` read) waits `~3.2 s`, keeping sustained CPU below ~20% while remaining live.
- **D4: Reactive `SessionView` vs remounting with saved state**
  - *Choice*: Pass `session: () => LoadedSession` into `createWorkspaceState` and remove `keyed` from `<Match when={ready()}>` in `workspace.tsx`.
  - *Why*: Preserves virtualizer measurements, DOM scroll offset, focus, inspector scroll position, and visited tab panels without flicker.
- **D5: Follow toggle placement in `LedgerToolbar`**
  - *Choice*: Place a compact Live / Paused button in `LedgerToolbar`'s right control group beside `Dim hidden`, rendered only when follow is supported (never in static reports).
  - *Why*: Identical layout in standalone SPA and embedded `<estela-workspace>` without crowding `SessionHeader`'s compact 38 px metrics bar.
- **D6: dsh plugin live signal via `ctx.sessions.binding(sessionId)` vs custom WebSocket or unconditional polling**
  - *Choice*: Inject `@deepseek-ai/dsh-api-session-controller` (`'sessions'`) and subscribe to `binding.eventSource` and `binding.session`. Degrade gracefully if `ctx.sessions` or the binding is absent.
  - *Why*: Reuses dsh's authenticated, auto-reconnecting `/api/remote.mux` WebSocket without custom routes, runtime dependencies, or idle polling.
- **D7: `Inspector` event cache invalidation across live updates**
  - *Choice*: Keep fetched `get-event` results across revisions when `session().traceId` is unchanged and the selected event's view signature (`id`, `source.file`, `source.line`, `source.offset`, `source.length`, shortened flag) is unchanged; drop stale entries when `traceId` changes, the event's signature changes, or a fetch errors.
- **D8: Pin-safe `TraceCache.add`**
  - *Choice*: When replacing an existing `TraceEntry` for the same `key` (live refresh) or evicting an LRU entry, abort `old.evicted` only if `old.pinned === 0`; if `old.pinned > 0` (active `withEvents` report export), mark `old.detached = true` and abort in `withEvents`'s `finally` when `pinned` reaches 0.

## 3. Detailed design

### 3.1 Entry points and request path

- **Standalone dev server**:
  1. `get-trace-view({ traceId })` returns `TraceViewResult` with `revision` (the current store revision for `session.key`).
  2. Once initial view is ready and follow is ON, browser calls `follow-trace({ traceId })` (DevFrame `action` RPC).
  3. Server validates `traceId`, opens/joins a `TraceFollowHandle` on `TraceFollowSource`, creates a stream sink on `estela:trace-follow` (`replayWindow: 1`), writes `{ kind: 'watching', revision, updatedAt }`, and returns `{ followId, revision }`.
  4. Browser subscribes to `trace-follow` with `followId` within `SUBSCRIBE_GRACE_MS` (5,000 ms). Unsubscribed sinks abort and release their watch handle; client cancel or socket close triggers `sink.signal` abort and releases the watch handle.
  5. On `{ kind: 'append', delta }`: if `delta.baseRevision === currentRevision`, browser applies `applyTraceDelta(prev, delta)` directly; otherwise (missed revision or gap) it triggers a single-flight `get-trace-view({ traceId })`.
  6. On `{ kind: 'reset', revision }`: if `revision > currentRevision`, browser runs a single-flight `get-trace-view({ traceId })`.
- **dsh plugin**:
  1. `apps/dsh-plugin/src/client/index.ts` adds `'sessions'` to `inject` (with `@deepseek-ai/dsh-api-session-controller` in `package.json` `dsh.client.inject`).
  2. `createEstelaSource(rpc, sessionId, sessions)` returns `{ open, event, subscribe }`.
  3. `createSourceClient(source)` adapts `subscribe` and optional delta responses into `LoadClient`'s follow interface so `createSessionLoad` runs the same follow/pause/retry state machine inside `<estela-workspace>`.

### 3.2 Interfaces

In `packages/rpc/src/trace-delta.ts` and `packages/rpc/src/trace-store-types.ts`:

```ts
export const MAX_DELTA_BYTES = 512 * 1024

export interface TraceViewAppend {
  traceId: string
  baseRevision: number
  revision: number
  events: TraceEvent[]
  session: Trace['session']
  agents: Trace['agents']
  skipped: Trace['skipped']
  sourceFiles: string[]
  view: Trace['view']
  summary: SessionSummary
  bytes: number
}

export type TraceRefreshUpdate =
  | { kind: 'unchanged'; revision: number }
  | { kind: 'append'; revision: number; delta: TraceViewAppend }
  | { kind: 'reset'; revision: number }

export interface TraceRefreshResult {
  update: TraceRefreshUpdate
  readMs: number
  watchedFiles: readonly string[]
}
```

In `packages/rpc/src/functions/trace-follow.ts`:

```ts
export const TRACE_FOLLOW_CHANNEL = 'trace-follow'

export type TraceFollowEvent =
  | { kind: 'watching'; revision: number; updatedAt: number }
  | { kind: 'append'; revision: number; updatedAt: number; delta: TraceViewAppend }
  | { kind: 'reset'; revision: number; updatedAt: number }
  | { kind: 'error'; revision: number; updatedAt: number; reason: string }

export interface FollowTraceResult {
  followId: string
  revision: number
}

export interface TraceFollowHandle {
  readonly revision: number
  onEvent: (listener: (event: TraceFollowEvent) => void) => () => void
  release: () => void
}

export interface TraceFollowSource {
  follow: (traceId: string) => Promise<TraceFollowHandle>
}
```

In `apps/web/src/embed/source.ts`:

```ts
export interface WorkspaceSource {
  open(): Promise<TraceViewResult>
  /** Optional incremental refresh from the currently displayed snapshot; falls back to `open()` when omitted. */
  refresh?(current: TraceViewResult): Promise<TraceViewResult | TraceViewAppend | undefined>
  event(traceId: string, id: string): Promise<EventDetail>
  subscribe?(onUpdate: () => void): () => void
}
```

### 3.3 Domain model, state, and data ownership

- **`diffTraceView(prevEntry, nextEntry, traceId, baseRevision, nextRevision, nextSummary)` (`packages/rpc/src/trace-delta.ts`)**:
  - Compares `prevEntry.view` and `nextEntry.view` (both already redacted, aliased, capped, and schema-checked via `fitView`).
  - Checks: same `maxString` and `withinBudget`, same `agent` / `agentVersion` / `capabilities`, `prevSourceFiles` is an exact prefix of `nextSourceFiles`, and for every `i < prevLen`, `prevEntry.prints[i] === nextEntry.prints[i]` and `isEqual(prevEvents[i], nextEvents[i])`.
  - If `nextLen === prevLen` and `session`, `agents`, `skipped`, and `sourceFiles` are equal → `{ kind: 'unchanged', revision: baseRevision }`.
  - If `nextLen > prevLen` and prefix matches → builds `TraceViewAppend` with `events = nextEvents.slice(prevLen)`; if UTF-8 serialized byte length `<= MAX_DELTA_BYTES`, returns `{ kind: 'append', revision: nextRevision, delta }`, else `{ kind: 'reset', revision: nextRevision }`.
  - Otherwise (truncation, rewrite, compaction setting `shadowedBy` on earlier events, cap step-down, `capabilities` change, or `prevEntry.view` absent) → `{ kind: 'reset', revision: nextRevision }`.
- **`applyTraceDelta(current, delta)` (`packages/rpc/src/trace-delta.ts`)**:
  - Pure helper returning a new `TraceViewResult` with `trace.events = [...current.trace.events, ...delta.events]` and updated `session`, `agents`, `skipped`, `sourceFiles`, `view`, `summary`, `bytes`, `revision`.
- **`TraceStore` (`packages/rpc/src/trace-store.ts`)**:
  - Tracks per-key `revisions = new Map<string, number>()` (starts at `1` on first load/seed, increments only when `refresh` detects a real change).
  - `view()` returns `revision` alongside `{ traceId, trace, summary, bytes }`.
  - `refresh(traceId, signal?)` reloads via `deps.load`, builds `nextEntry` and `nextEntry.view` + `nextSummary`, computes `diffTraceView` against the previously cached entry, atomically swaps the cache entry (preserving `prevEntry.view` and `revision` on `'unchanged'`, updating `stamps`), and returns `{ update, readMs, watchedFiles }`. On load failure, leaves `prevEntry` untouched and throws the scrubbed error.
  - `watchedTarget(traceId)` returns `{ key, targetPath, files }` for `SessionWatcher`.
- **`SessionWatcher` (`packages/server/src/sessions/session-watcher.ts`)**:
  - One ref-counted `WatchEntry` per `session.key`.
  - Watches `dirname(targetPath)` and every distinct parent directory of `watchedFiles` (plus `<session-stem>/subagents/` if it exists), filtering `dirname(targetPath)` events to `basename`, `${basename}-wal`, `${basename}-shm`, and sibling/child subagent paths. Never attaches recursive watchers over broad agent roots.
  - Debounces bursts (`250 ms`), enforces adaptive cooldown (`max(500 ms, min(15_000 ms, ceil(lastReadMs * 4)))`), guarantees single-flight refresh with a trailing `dirty` pass, adds newly discovered subagent directories after each refresh, falls back to `3_000 ms` stat polling if `fs.watch` fails (`EMFILE`/`ENOSPC`/error event), and cleans up every handle/timer on last release or `close()`.
- **Workspace reactive state (`apps/web/src/workspace/workspace-state.ts`)**:
  - `createWorkspaceState(session: () => LoadedSession)` memoizes `model`, `timeline`, `cost`, `turnCosts`, and `failures`.
  - `Ledger` tracks `pinnedToBottom` via `onScroll` (auto-tails only when following and within 24 px of bottom) and triggers `scrollToIndex` only on explicit `selectedKey` change / `reveal` / `setLayout` (never on background index shifts).
- **dsh plugin (`apps/dsh-plugin`)**:
  - `SessionRegistry.open` computes composite stamp over main log + known subagent source files from `WorkerStore`.
  - `client/follow.ts` subscribes to `binding.eventSource` (ignoring `transient` chunks and `prepend`) and `binding.session` (`running` transitions), debounces `260 ms` past dsh's `200 ms` batch flush, applies adaptive cooldown, retries once after `400 ms` if `session/open` returns the same `traceId` right after a durable event, and runs a `2_500 ms` subagent check tick only while `running === true` and subagent/tool activity is present.

### 3.4 State transitions and lifecycle

```mermaid
stateDiagram-v2
  [*] --> Loading: open workspace
  Loading --> ReadyLive: initial view loaded (live host)
  Loading --> ReadyStatic: report mode or no follow support
  Loading --> ErrorNoLog: NoLogError (dsh blank session)
  Loading --> ErrorFatal: load failed

  ErrorNoLog --> Loading: follow signal arrives (first durable event)
  ErrorFatal --> Loading: user clicks Retry

  state ReadyLive {
    [*] --> Watching
    Watching --> ApplyingDelta: append delta (baseRevision matches)
    ApplyingDelta --> Watching: session signal updated in place
    Watching --> Refreshing: reset signal or revision gap
    Refreshing --> Watching: get-trace-view updated
    Watching --> TransientError: server error event
    Refreshing --> TransientError: pull failed (keep last view)
    TransientError --> Watching: next append succeeds
    TransientError --> Refreshing: next reset or backoff retry
    Watching --> Paused: user clicks Pause
    Refreshing --> Paused: user clicks Pause (discard stale pull)
    TransientError --> Paused: user clicks Pause
    Paused --> Refreshing: user clicks Follow (catch up)
  }

  ReadyLive --> [*]: unmount / navigate away / dispose
```

### 3.5 Concurrency, idempotency, and retries

- **Server single-flight**: At most one `store.refresh(traceId)` runs per `session.key` at a time. File events during an in-flight refresh set `dirty = true` and schedule one trailing pass after cooldown.
- **Multi-tab sharing**: Two tabs following the same `traceId` share one `WatchEntry` and one `TraceStore.refresh`; both sinks receive the same `TraceFollowEvent`. If a second tab attaches at revision `R` while `append` `R -> R+1` fires, its `baseRevision` matches; if a tab lagged and missed `R`, its `baseRevision !== currentRevision` check cleanly falls back to `get-trace-view`.
- **Client single-flight**: Pulls (`get-trace-view`) coalesce via `fetchInFlight` + `pendingRevision`. While a full pull is in flight, incoming `append` deltas queue only as a `pendingRevision` so the pull resolves cleanly against the latest server state without stale merges.
- **Pinned `TraceEntry` safety**: `TraceCache.add` defers `old.evicted.abort()` whenever `old.pinned > 0` (`withEvents` report export), aborting once `pinned` drops to `0`.
- **Unsubscribed stream cleanup**: `follow-trace` mirrors `load-trace`'s `SUBSCRIBE_GRACE_MS = 5000` check on `owner.subscribedStreams`.

### 3.6 Failures and recovery

- **Transient read error on server**: `SessionWatcher` catches errors from `store.refresh`, emits `{ kind: 'error', revision: current, updatedAt, reason }` (redacted), keeps the cached `TraceEntry`, and backs off exponentially (`min(15_000, max(1_000, lastReadMs * 4) * 2^(errors - 1))`) until a read succeeds or the watcher stops.
- **`fs.watch` failure (`EMFILE`, `ENOSPC`, `EPERM`, or watcher error event)**: Closes the failed `FSWatcher` and switches that `WatchEntry` to a `3_000 ms` stat-poll loop over `watchedFiles` + `-wal` stamps.
- **WebSocket disconnect on dev server**: Existing `ConnectionLost` compact banner appears; stream closes cleanly without wiping the displayed view.
- **dsh plugin errors**: Every callback, timer, and promise is caught so no exception escapes to dsh.

### 3.7 Compatibility and migration

- **Rule update**: Update `AGENTS.md` to state that DevFrame streaming carries `load-progress` and `trace-follow` (bounded `append` deltas and `reset`/status signals; full snapshots still flow through `get-trace-view`).
- **Docs**: Update `docs/architecture/overview.md`, `docs/guide/workspace.md`, `docs/guide/dsh-plugin.md` (and their `.zh-CN.md` copies) in Batch 4.
- **Public interface**: `follow-trace` / `trace-follow` and `WorkspaceSource` are internal surfaces; no CLI flags or MCP schemas change.
- **Changeset**: `minor` changeset for `@rivus/estela` and `@rivus/dsh-estela`.

### 3.8 Security and privacy

- `TraceViewAppend` carries only redacted, aliased, view-capped events and metadata produced by the exact same `fitView` + `TraceIds` + `show` pipeline as `get-trace-view`. `error.reason` is scrubbed through `TraceStore`'s redactor.
- `SessionWatcher` watches only paths resolved from `TraceStore` / `SessionCatalog`.
- `apps/dsh-plugin` registers no HTTP/WS route, adds no runtime dependencies, writes nothing to disk, and enforces `principal.kind === 'owner'`.

## 4. Rollout and stability

- Ships through the standard Changesets npm release workflow (`@rivus/estela` and `@rivus/dsh-estela`).
- Performance and bundle budgets (`node scripts/check-budgets.mjs`) must pass on every batch, especially `apps/dsh-plugin/dist/client.js` gzip budget and `large-session-view` peak RSS.
- Rollback: reverting or deprecating restores snapshot-only behavior with zero persisted-data migration (`index.sqlite` unchanged).

## 5. Verification

### 5.1 Functional checks

- `packages/rpc`: `trace-delta.test.ts` (`diffTraceView` & `applyTraceDelta` exact equivalence with `get-trace-view`, compaction `shadowedBy` → `reset`, `maxString` budget step-down → `reset`, `sourceFiles` prefix change → `reset`, `>512 KB` burst → `reset`, unchanged no-op, duplicate unsafe id re-aliasing → `reset`); `trace-store.test.ts` (atomic swap, pin-safe `TraceCache.add` with concurrent `withEvents`, transient read failure keeps last entry); `trace-follow.test.ts` (`SUBSCRIBE_GRACE_MS` abort, cancel cleanup, multi-subscriber fanout).
- `packages/server`: `session-watcher.test.ts` (JSONL append → `append` delta, compaction/rewrite → `reset`, SQLite `-wal` modification, mid-session subagent file creation, unchanged shared-DB WAL write emits nothing, debounce + adaptive `lastReadMs * 4` throttle, single-flight coalescing, `EMFILE` stat-poll fallback, `server.close()` teardown).
- `apps/web`: Reactive `createWorkspaceState` & `SessionView` tests verifying `append` delta and `reset` updates preserve `filter`, `layout`, `dim`, `collapsed`, `expanded`, `range`, `selectedKey`, `tab`, `comparePick`, and inspector cache for unchanged events; `Ledger` auto-tail when pinned at bottom vs no-jump when scrolled up; Pause stops updates and Resume catches up; static report hides follow control.
- `apps/dsh-plugin`: `follow.test.ts` (`eventSource` durable vs `transient`/`prepend`, `NoLogError` auto-recovery, active-run subagent tick, dispose cleanup); `sessions.test.ts` (subagent composite stamp); `worker.test.ts` (worker-side delta refresh).

### 5.2 Failure and retry checks

- Mid-write partial/invalid JSON during follow refresh preserves the last good view in both `TraceStore` and `Workspace`, surfaces transient error on the follow control, and recovers automatically once the write completes.
- `fs.watch` failure falls back to stat polling without crashing.
- Missed `baseRevision` on the client triggers a clean `get-trace-view` resync.

### 5.3 Compatibility checks

- `node scripts/check-layers.mjs` and `node scripts/check-browser-bundle.mjs` pass.
- `apps/dsh-plugin/test/package-artifacts.test.ts` passes (`dist/host.mjs` free of `devframe` and `node:sqlite`).
- `node scripts/check-budgets.mjs` passes.

### 5.4 End-to-end acceptance

- `apps/e2e/src/e2e/live-follow.e2e.ts`: start `estela` on a synthetic JSONL session, open workspace, select an event and scroll up, append a new turn/request (delta path) and then a compaction (reset path), verify updates appear without reload while selection and scroll stay intact; Pause → append → stays frozen → Live → catches up.
- `apps/dsh-plugin/test/dsh.smoke.ts`: verify Estela View activates with `ctx.sessions` on `dsh 0.2.2-rc.5` and reflects a newly appended durable turn frame without reloading the tab.

## 6. Execution plan

### 6.1 Preconditions

- Approved Route 1 (wire-level `append`/`reset` delta now; parser-level incremental tracked in https://github.com/PerfectPan/agent-kit/issues/404).
- Clean `main` baseline after PR #227.

### 6.2 Completion contract

| Acceptance criterion | Proving batch & test |
| --- | --- |
| LF-AC1 | Batch 1 (`session-watcher.test.ts`), Batch 2 (`workspace.test.tsx`), Batch 4 (`live-follow.e2e.ts`) |
| LF-AC2 | Batch 1 (`trace-delta.test.ts`, `trace-store.test.ts`, `session-watcher.test.ts`), Batch 2 (`load-session.test.ts`) |
| LF-AC3 | Batch 2 (`load-session.test.ts`, `workspace.test.tsx`), Batch 4 (`live-follow.e2e.ts`) |
| LF-AC4 | Batch 2 (`workspace-state.test.ts`, `ledger.test.tsx`, `inspector.test.tsx`), Batch 4 (`live-follow.e2e.ts`) |
| LF-AC5 | Batch 1 (`session-watcher.test.ts` covering JSONL, atomic rename, WAL, subagent dir), Batch 3 (`dsh.smoke.ts` zstd) |
| LF-AC6 | Batch 1 (`session-watcher.test.ts` adaptive cooldown & single-flight) |
| LF-AC7 | Batch 1 (`trace-store.test.ts`, `session-watcher.test.ts`), Batch 2 (`load-session.test.ts`, `workspace.test.tsx`) |
| LF-AC8 | Batch 3 (`apps/dsh-plugin` `follow.test.ts`, `sessions.test.ts`, `worker.test.ts`, `dsh.smoke.ts`) |
| LF-AC9 | Batch 1 (`trace-follow.test.ts`, `session-watcher.test.ts`), Batch 3 (`lifecycle.test.ts`, `follow.test.ts`) |

### 6.3 Execution order

#### Batch 1: Server watcher, pin-safe `TraceStore.refresh` with `append`/`reset` delta, and DevFrame `follow-trace` stream

- **Task 1.1**: `packages/rpc/src/trace-delta.ts`, `packages/rpc/src/trace-cache.ts`, `packages/rpc/src/trace-store.ts`, `packages/rpc/src/trace-store-types.ts`
  - Change: Add `diffTraceView` & `applyTraceDelta` (`MAX_DELTA_BYTES = 512 KB`); make `TraceCache.add` pin-safe; add `revision` to `TraceViewResult`, plus `TraceStore.refresh` and `TraceStore.watchedTarget`.
  - Tests: `packages/rpc/src/trace-delta.test.ts`, `packages/rpc/src/trace-store.test.ts`.
- **Task 1.2**: `packages/rpc/src/functions/trace-follow.ts`, `packages/rpc/src/functions/service.ts`, `packages/rpc/src/index.ts`
  - Change: Define `TRACE_FOLLOW_CHANNEL`, `TraceFollowSource`, `follow-trace` action RPC with `SUBSCRIBE_GRACE_MS` cleanup and `sink.signal` release.
  - Tests: `packages/rpc/src/functions/trace-follow.test.ts`.
- **Task 1.3**: `packages/server/src/sessions/session-watcher.ts`, `packages/server/src/composition/estela-server.ts`
  - Change: Implement `SessionWatcher` (parent-dir + subagent-dir `fs.watch`, SQLite WAL filtering, debounce + `lastReadMs * 4` adaptive throttle, single-flight, `EMFILE` stat-poll fallback, `close()` teardown) and wire into `createEstelaServer`.
  - Tests: `packages/server/src/sessions/session-watcher.test.ts`, `packages/server/test/estela-server.test.ts`.
- **Exit condition**: `pnpm test`, `pnpm typecheck`, `pnpm lint`, `node scripts/check-layers.mjs`, `node scripts/check-browser-bundle.mjs` pass.

#### Batch 2: Reactive web workspace, delta follow loop, and scroll/selection preservation

- **Task 2.1**: `apps/web/src/workspace/workspace-state.ts`, `session-view.tsx`, `workspace.tsx`, `ledger/ledger.tsx`, `inspector/inspector.tsx`, `inspector/context-compare.tsx`
  - Change: Convert `createWorkspaceState` to `() => LoadedSession` with memoized `model`/`timeline`/`cost`/`turnCosts`/`failures`; remove `keyed` from `<Match when={ready()}>`; decouple `Ledger` auto-scroll from background index shifts and add pinned-at-bottom auto-tail; make `Inspector` event cache revision-aware.
  - Tests: `workspace-state.test.ts`, `workspace.test.tsx`, `inspector.test.tsx`.
- **Task 2.2**: `apps/web/src/workspace/load-session.ts`, `apps/web/src/shell/app-shell.tsx`, `apps/web/src/workspace/ledger/ledger-toolbar.tsx`, `apps/web/src/i18n/dictionary.{en,zh-CN}.ts`
  - Change: Add follow lifecycle to `createSessionLoad` (default ON on live hosts, apply `append` deltas in place when `baseRevision` matches, single-flight `traceView` pull on `reset` or revision gap, transient error state without dropping view, Pause/Resume); wire `followTrace`/`subscribeFollow` in `app-shell.tsx`; add Live/Pause button to `LedgerToolbar` (hidden in report mode) with `en`/`zh-CN` strings.
  - Tests: `load-session.test.ts`, `workspace.test.tsx`.
- **Exit condition**: `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm build`, `node scripts/check-budgets.mjs` pass.

#### Batch 3: `@rivus/dsh-estela` live follow over `ctx.sessions` and `<estela-workspace>` embed

- **Task 3.1**: `apps/web/src/embed/source.ts`, `apps/web/src/embed/load-client.ts`, `apps/web/src/embed/estela-workspace.tsx`
  - Change: Add optional `subscribe` and `refresh` to `WorkspaceSource`; adapt them into `LoadClient` follow hooks in `createSourceClient` (supporting `append` deltas, `reset` fallback, and `NoLogError` → live recovery).
  - Tests: `apps/web/src/embed/estela-workspace.test.ts`.
- **Task 3.2**: `apps/dsh-plugin/package.json`, `apps/dsh-plugin/src/contract/`, `apps/dsh-plugin/src/client/`, `apps/dsh-plugin/src/host/`
  - Change: Inject `@deepseek-ai/dsh-api-session-controller` (`'sessions'`); implement `client/follow.ts` over `ctx.sessions.binding(sessionId)` (`eventSource` + `session`) with `260 ms` settle debounce, adaptive throttle, single trailing retry, and active-run subagent tick; extend `SessionRegistry` composite stamp with known subagent files and add worker-side delta refresh returning `append` or full view.
  - Tests: `follow.test.ts`, `source.test.ts`, `sessions.test.ts`, `worker.test.ts`, `dsh.smoke.ts`.
- **Exit condition**: `pnpm test`, `pnpm build`, `node scripts/check-budgets.mjs`, `cd apps/dsh-plugin && pnpm run test:smoke` pass.

#### Batch 4: E2E tests, bilingual docs, changesets, and Plan 0011 retirement

- **Task 4.1**: `apps/e2e/src/e2e/live-follow.e2e.ts`
  - Change: Add Playwright E2E coverage for live append delta, compaction reset, scroll/selection preservation, and Pause/Resume.
- **Task 4.2**: `AGENTS.md`, `docs/architecture/overview.{md,zh-CN.md}`, `docs/guide/workspace.{md,zh-CN.md}`, `docs/guide/dsh-plugin.{md,zh-CN.md}`, `.changeset/live-follow.md`, delete `docs/plans/0011-live-follow.md` and update `docs/plans/README.md`
  - Change: Update streaming rule and user/architecture docs, add `minor` changesets for `@rivus/estela` and `@rivus/dsh-estela`, retire this plan per `docs/AGENTS.md` §4.
- **Exit condition**: All repository gates, `apps/e2e` `test:smoke` + `test:e2e`, `apps/dsh-plugin` `test:smoke`, and `apps/site` build/check pass.

### 6.4 Validation ledger

| Batch | Command or evidence | Expected result |
| --- | --- | --- |
| Batch 1 | `pnpm --filter @rivus/estela-rpc --filter @rivus/estela-server test && node scripts/check-layers.mjs && node scripts/check-browser-bundle.mjs` | All tests and browser-bundle checks pass |
| Batch 2 | `pnpm --filter @rivus/estela-web test && pnpm build && node scripts/check-budgets.mjs` | All web tests and size/perf budgets pass |
| Batch 3 | `pnpm --filter @rivus/dsh-estela test && pnpm build && node scripts/check-budgets.mjs && (cd apps/dsh-plugin && pnpm run test:smoke)` | Plugin unit tests, `dist/client.js` gzip budget, and `dsh web` live smoke pass |
| Batch 4 | Full repo gates (`gh repo-checks`, `check-doc-translations`, `check-conventions`, `format`, `lint`, `typecheck`, `test`, `build`, `check-budgets`, `apps/e2e` smoke+e2e, `apps/dsh-plugin` smoke, `apps/site` build) | All gates green; PR body includes Plan retirement table |

### 6.5 Rollback per batch

Each batch lands as an independent, buildable PR with no persisted-data migration:
- Batch 1 can be reverted cleanly without affecting the browser (`follow-trace` is additive).
- Batch 2 can be reverted without touching server code.
- Batch 3 can be reverted independently of standalone dev-server live follow.

## 7. Risks and open questions

| Item | Type | Impact | Owner | Next step |
| --- | --- | --- | --- | --- |
| `dsh.client.inject: ['@deepseek-ai/dsh-api-session-controller']` runtime activation in third-party plugin on `dsh 0.2.2-rc.5` | risk | If third-party `client.inject` requires a different specifier or extra service, `ctx.sessions` could be unavailable | PerfectPan | Verify directly in `dsh.smoke.ts` in Batch 3; keep `ctx.sessions` optional so plugin degrades cleanly |
| `dist/client.js` gzip size budget | risk | Adding follow state machine + delta apply + toolbar control increases embed bundle slightly | PerfectPan | Measure with `check-budgets.mjs` at Batch 2 and Batch 3; keep follow logic minimal |
| Windows `fs.watch` directory event quirks & file locking during active writes | risk | Missed events or `EBUSY` on Windows CI | PerfectPan | Cover Windows path in `session-watcher.test.ts` and rely on `CI/windows-latest` + retry/fallback poll |
| Subagent log updates in `dsh web` while parent `eventSource` is quiet | risk | Subagent lane could lag until parent receives a tool result | PerfectPan | Mitigated by composite subagent stamp in `SessionRegistry` + `2_500 ms` active-run-only tick while `running === true` |
| Parser-level re-read CPU on very large (100 MB+) sessions before `agent-kit#404` lands | risk | Elevated server CPU on rapid updates to 100 MB+ logs | PerfectPan | Mitigated by `lastReadMs * 4` adaptive cooldown + single-flight; upgrade `TraceStore.refresh` once https://github.com/PerfectPan/agent-kit/issues/404 ships |

## 8. Retirement

Retire this plan in its final delivery PR (Batch 4) following [`docs/AGENTS.md` §4](../AGENTS.md#4-retiring-a-plan): add the `Plan retirement` table under `## Summary`, migrate lasting constraints into `AGENTS.md`, `docs/architecture/overview.{md,zh-CN.md}`, and `docs/guide/`, open follow-up issues for any deferred items, update `docs/plans/README.md`, and delete `docs/plans/0011-live-follow.md`.
