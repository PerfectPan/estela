import type { IndexSummary, SessionIndex } from '@rivus/estela-runtime-node'
import type { ResolvedSession } from '@rivus/estela-core'
import type { AgentListEntry, ListSessionsResult, SessionsSignal } from '@rivus/estela-rpc'
import type { Trace } from '@rivus/estela-schema'
import { sessionAdapterHome, type SessionAdapter, type SessionAdapters } from '@rivus/agent-kit/sessions'
import { SESSION_SUMMARY_VERSION, type SessionTarget } from '@rivus/agent-kit/transcript'
import { openSessionIndex } from '@rivus/estela-runtime-node'
import {
  agentState,
  discoverRows,
  progressOf,
  type AgentProgress,
  type AgentState,
  type UnreadableRoot,
} from './discover.ts'
import {
  activityLabel,
  indexHeadOf,
  publicRow,
  withinDirectory,
  currentSummary,
  rowFromIndex,
  sameRow,
  type SessionQuery,
  summarizeRow,
  type LiveRow,
  type SummarizeResult,
} from './rows.ts'
import type { ShellPlatform } from '../sessions/load.ts'
import { serverRedaction, type HomeRedaction, type Redactor } from '../sessions/redaction.ts'
import { createShellPlatform, hardenPlatform } from '../sessions/node-platform.ts'
import { errorMessage, parseReadFailure } from '../sessions/read-failure.ts'
import { oneLine, traceIdOf } from '../sessions/target.ts'
import { ContentSearch } from './content-search.ts'
import { SummaryQueue } from './summary-queue.ts'
import { snapshotPricing } from '@rivus/estela-kernel'
import { adapterDisplayName, builtinAdapters, keepsSessionsInDatabase } from '../sessions/adapters.ts'

export type { AgentProgress, UnreadableRoot } from './discover.ts'

const CONCURRENCY = 4
/** A file at least this large is summarized alone (a 355 MB Codex log loads to about 3 GB). */
const HEAVY_BYTES = 64 * 1024 * 1024
/** Finished summaries are written to the index and announced to browsers at most this often. */
const FLUSH_MS = 150
/**
 * Keep kit-based summary versions distinct from version 1, written by the former `host-*`
 * reader packages, whose usage merging and decoding differ. Cache versions are compared for
 * equality, so this offset must stay.
 */
const HOST_ERA_OFFSET = 1
/**
 * Bump this whenever what the index stores for a session (such as its prompt rule) changes
 * without a change to the kit's SESSION_SUMMARY_VERSION, so cached rows are recomputed.
 */
const INDEX_CONTENT_REVISION = 3
const INDEX_SUMMARY_VERSION = SESSION_SUMMARY_VERSION + HOST_ERA_OFFSET + INDEX_CONTENT_REVISION

export interface CatalogOptions {
  /**
   * Omit to enumerate the kit's built-in adapters. When supplied, discovery enumerates only
   * these adapters, while summary reads merge them with the built-ins by agent id.
   */
  adapters?: SessionAdapters
  platform?: ShellPlatform
  index?: SessionIndex
  noIndex?: boolean
  /** Disable browser event indexing and search independently of the summary cache. */
  contentIndex?: boolean
  /** Queue summaries without running them until `resumeSummaries()`: the server starts first. */
  deferSummaries?: boolean
  /**
   * Redact session text in list rows and picker labels (titles, projects, prompts). `false` only where the
   * server's `redacts` option is `false`; the default redacts.
   */
  redacts?: boolean
  /** Receives the latest revision and pending count after a pass that changed them; one pass makes one call. */
  announce?: (signal: SessionsSignal) => void
}

/**
 * The shell's session catalog: rows from the index and the latest `discover` pass,
 * summaries computed newest (or visible) first at 4 at a time, and trace id → target resolution for
 * the TraceStore, which loads and holds the traces.
 */
export class SessionCatalog {
  private readonly adapters: SessionAdapters | undefined
  private readonly adapterList: readonly SessionAdapter[]
  private readonly platform: ShellPlatform
  private readonly index: SessionIndex
  private readonly content: ContentSearch | undefined
  /** Always on: working directories, read errors, and the roots that were checked. */
  private readonly redaction: HomeRedaction
  /** Session text (titles, projects, prompts): on unless the server was created with `redacts: false`. */
  private readonly redact: Redactor
  private readonly onAnnounce: ((signal: SessionsSignal) => void) | undefined
  private readonly agentStates: AgentState[]
  private rows = new Map<string, LiveRow>()
  /** Trace ids the server resolves: discovered rows and sessions opened from the command line. */
  private readonly targets = new Map<string, SessionTarget>()
  /** Rows that disappeared in a re-read, by the revision they were removed at. */
  private readonly removed = new Map<string, number>()
  private readonly queue: SummaryQueue<LiveRow>
  private readonly finished: IndexSummary[] = []
  private started: Promise<void> | undefined
  private discovery: Promise<void> | undefined
  private cachedStart = false
  private revision = 0
  private flushTimer: ReturnType<typeof setTimeout> | undefined
  private closed = false

  constructor(options: CatalogOptions = {}) {
    this.adapters = options.adapters
    this.adapterList = Object.values(this.adapters ?? builtinAdapters).filter(adapter => adapter !== undefined)
    this.platform = options.platform ? hardenPlatform(options.platform) : createShellPlatform()
    this.redaction = serverRedaction(this.platform.home)
    // Titles and prompts are session text, redacted like the workspace: the server's `redacts` decides.
    this.redact = options.redacts === false ? text => text : this.redaction.text
    this.onAnnounce = options.announce
    this.index =
      options.index
      ?? openSessionIndex({
        enabled: options.noIndex !== true,
        homeDir: this.platform.home,
        env: this.platform.env,
        summaryVersion: INDEX_SUMMARY_VERSION,
      })
    this.content =
      this.index.content && options.contentIndex !== false && !options.noIndex
        ? new ContentSearch(this.index.content, this.platform, this.adapters, this.redaction)
        : undefined
    this.agentStates = this.adapterList.map(agentState)
    this.queue = new SummaryQueue<LiveRow>(
      {
        concurrency: CONCURRENCY,
        key: row => row.traceId,
        rank: row => row.lastActiveAt,
        // A database row's size is the shared database file; its summary reads rows through the
        // adapter instead of holding the file in memory, so it does not have to run alone.
        heavy: row => !keepsSessionsInDatabase(row.target.agent) && row.size >= HEAVY_BYTES,
        run: row => this.summarize(row),
      },
      options.deferSummaries === true,
    )
  }

  resumeSummaries(): void {
    this.queue.resume()
  }

  /**
   * Rows are ready when this resolves. With an index from an earlier launch that is at once
   * (its rows and cached numbers), and the `discover` pass runs behind it; otherwise it waits
   * for `discover`. `onProgress` reports that pass per agent.
   */
  start(onProgress?: (agents: readonly AgentProgress[]) => void): Promise<void> {
    this.started ??= this.begin(onProgress)
    return this.started
  }

  /** Why the index could not be opened; the catalog then runs as with `--no-index`. */
  get indexUnavailable(): string | undefined {
    // The reason names the cache path: always `~`, whatever the server's `redacts` says.
    return this.index.unavailable ? this.redaction.text(this.index.unavailable) : undefined
  }

  /**
   * The roots the `discover` pass could not read at all, empty before it has run. When the pass succeeds, each is
   * also a "could not read" row of its agent; when it fails, no row of the pass is shown, so the terminal line is
   * the only place the root is named. Paths are `~`, whatever the server's `redacts` says. Complete once the pass
   * has ended, whether it succeeded or failed.
   */
  get unreadableRoots(): UnreadableRoot[] {
    return this.agentStates.flatMap(state =>
      state.unreadable.map(root => ({
        agent: state.adapter.agent,
        displayName: adapterDisplayName(state.adapter),
        path: this.redaction.text(root.path),
        reason: this.redaction.text(root.message),
        code: root.code,
      })),
    )
  }

  /** `true` when `start` served rows from the index while `discover` runs. */
  get startedFromIndex(): boolean {
    return this.cachedStart
  }

  /** Resolves when this launch's `discover` pass is done. */
  async discovered(): Promise<void> {
    await this.start()
    await this.discovery
  }

  /**
   * Resolves when discovery is done, no summary is queued or running, and the last batch is written. Closing
   * the catalog ends the wait for summaries at once (one still running is dropped, with its batch); it does not
   * end the wait for discovery, which goes on until its pass is done.
   */
  async whenIdle(): Promise<void> {
    await this.discovered()
    await this.queue.whenIdle()
    if (!this.closed) {
      this.flush()
    }
  }

  /**
   * Register a session given on the command line, already loaded as `trace` (the shell loads it
   * before the server listens). Returns its trace id, which is the file's list row trace id when it has one.
   */
  openPath(target: SessionTarget, trace: Trace): string {
    // Same trace id as the file's list row: the session id counts only in the `path#id` form.
    const traceId = traceIdOf({ ...target, agent: trace.agent || 'estela' })
    this.targets.set(traceId, target)
    return traceId
  }

  /** The TraceStore's resolver: every list row and every opened path. The trace id is the cache key. */
  resolve(traceId: string): ResolvedSession | undefined {
    const target = this.targets.get(traceId)
    return target === undefined ? undefined : { key: traceId, target }
  }

  pickChoices(): { value: string; label: string }[] {
    const names = new Map(this.adapterList.map(adapter => [adapter.agent, adapterDisplayName(adapter)]))
    return this.sortedRows()
      .filter(row => !row.error)
      .map(row => ({
        value: row.traceId,
        label: [
          row.title ? this.redact(row.title) : 'Untitled',
          names.get(row.target.agent) ?? row.target.agent,
          row.project ? this.redact(row.project) : '',
          activityLabel(row.lastActiveAt),
        ]
          .map(oneLine)
          .filter(part => part.length > 0)
          .join(' · '),
      }))
  }

  /**
   * `redact` replaces the catalog's own rule (the server's `redacts`) for this call's titles, projects, and prompts;
   * the MCP tools pass one that always redacts, because a prompt is shortened after redaction. `input.cwd`
   * keeps only the rows recorded in that directory, compared before any redaction.
   */
  async listSessions(input: SessionQuery = {}, redact: Redactor = this.redact): Promise<ListSessionsResult> {
    await this.start()
    if (input.first && input.first.length > 0) {
      this.queue.prioritize(input.first)
    }
    const query = input.query?.replace(/\p{Cc}/gu, ' ').trim() ?? ''
    const contentSearch = input.promptsOnly ? undefined : this.content
    const content =
      query && contentSearch
        ? await contentSearch.search(query).catch(() => ({ hits: [], skipped: this.rows.size, pending: false }))
        : undefined
    const since = input.since
    const cwd = input.cwd
    const sorted = this.sortedRows()
    const rows = sorted
      .filter(row => since === undefined || row.revision > since)
      // Against the recorded directory: two directories can redact to the same text.
      .filter(
        row =>
          cwd === undefined
          || withinDirectory(row.rawCwd, cwd, this.redaction.homes, this.platform.os ?? process.platform),
      )
      .map(row => publicRow(row, redact))
    const removed =
      since === undefined ? [] : [...this.removed].filter(([, at]) => at > since).map(([traceId]) => traceId)
    const matches = query ? this.search(query, sorted, content) : undefined
    return {
      agents: this.agentEntries(),
      rows,
      complete: since === undefined,
      ...(removed.length > 0 ? { removed } : {}),
      ...(matches ? { matches } : {}),
      ...(contentSearch ? { contentEnabled: true } : {}),
      ...(content ? { content } : {}),
      pending: this.pendingCount(),
      revision: this.revision,
      pricesVersion: snapshotPricing().version,
    }
  }

  /**
   * Writes the summaries finished so far once and closes the index. After it returns no summary starts, no
   * flush timer is armed, and nothing is announced: a summary still running ends with its result dropped.
   */
  close(): void {
    this.closed = true
    this.queue.stop()
    this.content?.close()
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
    }
    this.flush()
    this.index.close()
  }

  private async begin(onProgress?: (agents: readonly AgentProgress[]) => void): Promise<void> {
    const stored = this.readIndex(() => this.index.rows(), [])
    const run = () => this.discover(onProgress)
    if (stored.length === 0) {
      this.discovery = run()
      await this.discovery
      return
    }
    for (const entry of stored) {
      const row = rowFromIndex(entry, this.redaction.text)
      row.revision = this.bump()
      this.rows.set(row.traceId, row)
      this.targets.set(row.traceId, row.target)
    }
    this.cachedStart = true
    this.announce()
    this.discovery = run()
    this.discovery.catch(() => this.content?.close())
  }

  private async discover(onProgress?: (agents: readonly AgentProgress[]) => void): Promise<void> {
    const fresh = await discoverRows(this.agentStates, this.platform, () =>
      onProgress?.(progressOf(this.agentStates, this.redaction.text)),
    )
    // Closed while the pass ran: its rows are neither indexed nor queued for a summary.
    if (this.closed) {
      return
    }
    const gone: string[] = []
    for (const traceId of this.rows.keys()) {
      if (!fresh.has(traceId)) {
        this.removed.set(traceId, this.bump())
        this.targets.delete(traceId)
        gone.push(traceId)
      }
    }
    const pending: LiveRow[] = []
    for (const row of fresh.values()) {
      const old = this.rows.get(row.traceId)
      if (!row.error) {
        // Same file (size and raw mtime): keep the summary; otherwise ask the index for this key.
        const summary =
          old?.summary && !old.error && old.size === row.size && old.mtimeMs === row.mtimeMs
            ? old.summary
            : currentSummary(this.readIndex(() => this.index.get(row.traceId, row.size, row.mtimeMs), undefined))
        if (summary) {
          row.summary = summary
          row.pending = false
        } else {
          pending.push(row)
        }
      }
      // Unchanged content keeps its revision, so a second launch's delta is empty.
      row.revision = old && sameRow(old, row) ? old.revision : this.bump()
      this.targets.set(row.traceId, row.target)
    }
    this.rows = fresh
    try {
      this.index.remove(gone)
      this.index.putHeads([...fresh.values()].filter(row => !row.error).map(indexHeadOf))
    } catch {
      // The index is a cache: a failed write costs a re-read next launch.
    }
    this.announce()
    this.content?.discovered(fresh)
    this.queue.add(pending)
  }

  private async summarize(row: LiveRow): Promise<void> {
    const adapter = this.adapterList.find(candidate => candidate.agent === row.target.agent)
    let result: SummarizeResult
    try {
      if (!adapter) {
        throw new Error(`${row.target.agent}: agent is not registered`)
      }
      result = await summarizeRow(this.platform, this.adapters, row.target)
    } catch (error) {
      result = { error: parseReadFailure(errorMessage(error), this.redaction.text, row.target.path) }
    }
    // Closed while the summary ran: the result is dropped, so it reaches neither the index nor a browser.
    if (this.closed) {
      return
    }
    if ('error' in result) {
      // Not cached: the head stays, the numbers stay undefined, and the reason is shown.
      row.error = result.error
    } else {
      row.summary = result.summary
      this.finished.push({ ...indexHeadOf(row), summary: result.summary, prompts: result.prompts })
    }
    row.pending = false
    row.revision = this.bump()
    this.flushTimer ??= setTimeout(() => {
      this.flushTimer = undefined
      this.flush()
    }, FLUSH_MS)
  }

  /** One transaction per batch of finished summaries, then one push to the browsers. */
  private flush(): void {
    const batch = this.finished.splice(0)
    if (batch.length > 0) {
      try {
        this.index.putSummaries(batch)
      } catch {
        // The index is a cache: a failed write costs a re-read next launch.
      }
    }
    this.announce()
  }

  private announce(): void {
    this.onAnnounce?.({ revision: this.revision, pending: this.pendingCount() })
  }

  private search(query: string, rows: LiveRow[], content: ListSessionsResult['content']): string[] {
    const indexed = this.readIndex(() => this.index.search(query), undefined)
    const matches = new Set(indexed)
    if (!indexed) {
      // --no-index, index unavailable or busy: search titles and first prompts in memory.
      const text = query.toLowerCase()
      for (const row of rows) {
        if (row.title?.toLowerCase().includes(text) || row.firstPrompt?.toLowerCase().includes(text)) {
          matches.add(row.traceId)
        }
      }
    }
    for (const hit of content?.hits ?? []) {
      matches.add(hit.traceId)
    }
    return rows.filter(row => matches.has(row.traceId)).map(row => row.traceId)
  }

  /** An index error (busy, I/O) never stops the list: the row stays unsummarized or the search runs in memory. */
  private readIndex<T>(read: () => T, fallback: T): T {
    try {
      return read()
    } catch {
      return fallback
    }
  }

  private agentEntries(): AgentListEntry[] {
    return this.agentStates.map(state => {
      let count = 0
      for (const row of this.rows.values()) {
        if (row.target.agent === state.adapter.agent) {
          count += 1
        }
      }
      const roots =
        state.found.length > 0
          ? state.found
          : state.missing.length > 0
            ? state.missing
            : state.adapter.roots(
                sessionAdapterHome(state.adapter, { env: this.platform.env, home: this.platform.home }),
              )
      const checked = roots.map(this.redaction.text).join(', ')
      return {
        id: state.adapter.agent,
        displayName: adapterDisplayName(state.adapter),
        count,
        ...(count === 0 && checked ? { checked } : {}),
      }
    })
  }

  private sortedRows(): LiveRow[] {
    return [...this.rows.values()].toSorted((a, b) => b.lastActiveAt - a.lastActiveAt)
  }

  private pendingCount(): number {
    let count = 0
    for (const row of this.rows.values()) {
      if (row.pending) {
        count += 1
      }
    }
    return count
  }

  private bump(): number {
    this.revision += 1
    return this.revision
  }
}
