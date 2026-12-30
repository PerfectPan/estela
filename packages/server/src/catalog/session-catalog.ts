import type { SessionAdapter, SessionAdapters } from "@rivus/agent-kit/sessions";
import type { SessionTarget } from "@rivus/agent-kit/transcript";
import type {
  AgentListEntry,
  ContentSearchStatus,
  ListSessionsResult,
  ResolvedSession,
  SessionsSignal
} from "@rivus/estela-core";
import type { Trace } from "@rivus/estela-kernel";
import type { IndexSummary, SessionIndex } from "../index/index.ts";
import type { ShellPlatform } from "../sessions/load.ts";
import type { HomeRedaction, Redactor } from "../sessions/redaction.ts";
import { sessionAdapterHome } from "@rivus/agent-kit/sessions";
import { SESSION_SUMMARY_VERSION } from "@rivus/agent-kit/transcript";
import { snapshotPricing } from "@rivus/estela-kernel";
import { openSessionIndex } from "../index/index.ts";
import { adapterDisplayName, builtinAdapters, keepsSessionsInDatabase } from "../sessions/adapters.ts";
import { createShellPlatform, hardenPlatform } from "../sessions/node-platform.ts";
import { errorMessage, parseReadFailure } from "../sessions/read-failure.ts";
import { serverRedaction } from "../sessions/redaction.ts";
import { oneLine, traceIdOf } from "../sessions/target.ts";
import { ContentSearch, type ContentSearchResults } from "./content-search.ts";
import * as r from "./rows.ts";
import { SummaryQueue } from "./summary-queue.ts";

export type { AgentProgress, UnreadableRoot } from "./rows.ts";

const CONCURRENCY = 4;
const HEAVY_BYTES = 64 * 1024 * 1024;
const FLUSH_MS = 150;
const HOST_ERA_OFFSET = 1;
/**
 * Bump this whenever what the index stores for a session changes without a change to the kit's
 * SESSION_SUMMARY_VERSION, so cached rows are recomputed.
 */
const INDEX_CONTENT_REVISION = 4;
const INDEX_SUMMARY_VERSION = SESSION_SUMMARY_VERSION + HOST_ERA_OFFSET + INDEX_CONTENT_REVISION;

export type CatalogOptions = {
  adapters?: SessionAdapters;
  platform?: ShellPlatform;
  redaction?: HomeRedaction;
  index?: SessionIndex;
  noIndex?: boolean;
  contentIndex?: boolean;
  deferSummaries?: boolean;
  redacts?: boolean;
  announce?: (s: SessionsSignal) => void;
};

export class SessionCatalog {
  private readonly adapters: SessionAdapters | undefined;
  private readonly adapterList: readonly SessionAdapter[];
  private readonly platform: ShellPlatform;
  private readonly index: SessionIndex | undefined;
  private readonly indexUnavailableReason: string | undefined;
  private readonly content: ContentSearch | undefined;
  private readonly redaction: HomeRedaction;
  private readonly redact: Redactor;
  private readonly onAnnounce: ((signal: SessionsSignal) => void) | undefined;
  private readonly agentStates: r.AgentState[];
  private rows = new Map<string, r.LiveRow>();
  private readonly targets = new Map<string, SessionTarget>();
  private readonly removed = new Map<string, number>();
  private readonly queue: SummaryQueue<r.LiveRow>;
  private readonly finished: IndexSummary[] = [];
  private started: Promise<void> | undefined;
  private discovery: Promise<void> | undefined;
  private cachedStart = false;
  private revision = 0;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;

  constructor(options: CatalogOptions = {}) {
    this.adapters = options.adapters;
    this.adapterList = Object.values(this.adapters ?? builtinAdapters).filter((a) => a !== undefined);
    this.platform = options.platform ? hardenPlatform(options.platform) : createShellPlatform();
    this.redaction = options.redaction ?? serverRedaction(this.platform.home);
    this.redact = options.redacts === false ? (text) => text : this.redaction.text;
    this.onAnnounce = options.announce;
    const opened = options.index
      ? undefined
      : openSessionIndex({
          enabled: options.noIndex !== true,
          homeDir: this.platform.home,
          env: this.platform.env,
          summaryVersion: INDEX_SUMMARY_VERSION
        });
    this.index = options.index ?? (opened?.status === "open" ? opened : undefined);
    this.indexUnavailableReason = opened?.status === "unavailable" ? opened.reason : undefined;
    this.content =
      this.index?.content && options.contentIndex !== false && !options.noIndex
        ? new ContentSearch(this.index.content, this.platform, this.adapters, this.redaction)
        : undefined;
    this.agentStates = this.adapterList.map(r.agentState);
    this.queue = new SummaryQueue<r.LiveRow>(
      {
        concurrency: CONCURRENCY,
        key: (row) => row.traceId,
        rank: (row) => row.lastActiveAt,
        heavy: (row) => !keepsSessionsInDatabase(row.target.agent) && row.size >= HEAVY_BYTES,
        run: (row) => this.summarize(row)
      },
      options.deferSummaries === true
    );
  }

  resumeSummaries = (): void => this.queue.resume();
  start = (onProgress?: (agents: readonly r.AgentProgress[]) => void): Promise<void> =>
    (this.started ??= this.begin(onProgress));
  get indexUnavailable(): string | undefined {
    return this.indexUnavailableReason ? this.redaction.text(this.indexUnavailableReason) : undefined;
  }
  get startedFromIndex(): boolean {
    return this.cachedStart;
  }
  get unreadableRoots(): r.UnreadableRoot[] {
    return this.agentStates.flatMap((s) =>
      s.unreadable.map((root) => ({
        agent: s.adapter.agent,
        displayName: adapterDisplayName(s.adapter),
        path: this.redaction.text(root.path),
        reason: this.redaction.text(root.message),
        code: root.code
      }))
    );
  }
  async discovered(): Promise<void> {
    await this.start();
    await this.discovery;
  }
  async whenIdle(): Promise<void> {
    await this.discovered();
    await this.queue.whenIdle();
    if (!this.closed) {
      this.flush();
    }
  }
  openPath(target: SessionTarget, trace: Trace): string {
    const traceId = traceIdOf({ ...target, agent: trace.agent || "estela" });
    this.targets.set(traceId, target);
    return traceId;
  }
  resolve(traceId: string): ResolvedSession | undefined {
    const target = this.targets.get(traceId);
    return target === undefined ? undefined : { key: traceId, target };
  }
  pickChoices(): { value: string; label: string }[] {
    const names = new Map(this.adapterList.map((a) => [a.agent, adapterDisplayName(a)]));
    return this.sortedRows()
      .filter((row) => row.state !== "failed")
      .map((row) => ({
        value: row.traceId,
        label: [
          row.title ? this.redact(row.title) : "Untitled",
          names.get(row.target.agent) ?? row.target.agent,
          row.project ? this.redact(row.project) : "",
          r.activityLabel(row.lastActiveAt)
        ]
          .map(oneLine)
          .filter(Boolean)
          .join(" · ")
      }));
  }
  async listSessions(input: r.SessionQuery = {}, redact: Redactor = this.redact): Promise<ListSessionsResult> {
    await this.start();
    if (input.first?.length) {
      this.queue.prioritize(input.first);
    }
    const query = input.query?.replace(/\p{Cc}/gu, " ").trim() ?? "";
    const cs = input.promptsOnly ? undefined : this.content;
    const fallback = (): ContentSearchResults => ({
      status: "results",
      hits: [],
      skipped: this.rows.size,
      pending: false
    });
    const content: ContentSearchStatus = !cs
      ? { status: "disabled" }
      : query
        ? await cs.search(query).catch(fallback)
        : { status: "idle" };
    const { since, cwd } = input;
    const sorted = this.sortedRows();
    const rows = sorted
      .filter(
        (row) =>
          (since === undefined || row.revision > since) &&
          (cwd === undefined ||
            r.withinDirectory(row.rawCwd, cwd, this.redaction.homes, this.platform.os ?? process.platform))
      )
      .map((row) => r.publicRow(row, redact));
    const matches = query ? this.search(query, sorted, content) : undefined;
    const base = {
      agents: this.agentEntries(),
      rows,
      ...(matches ? { matches } : {}),
      content,
      pending: this.pendingCount(),
      revision: this.revision,
      pricesVersion: snapshotPricing().version
    };
    return since === undefined
      ? { ...base, complete: true }
      : { ...base, complete: false, removed: [...this.removed].filter(([, at]) => at > since).map(([id]) => id) };
  }
  close(): void {
    this.closed = true;
    this.queue.stop();
    this.content?.close();
    clearTimeout(this.flushTimer);
    this.flush();
    this.index?.close();
  }
  private async begin(onProgress?: (agents: readonly r.AgentProgress[]) => void): Promise<void> {
    const stored = this.readIndex((index) => index.rows(), []);
    const run = () => this.discover(onProgress);
    if (stored.length === 0) {
      await (this.discovery = run());
      return;
    }
    for (const entry of stored) {
      const row = r.rowFromIndex(entry, this.redaction.text);
      row.revision = ++this.revision;
      this.rows.set(row.traceId, row);
      this.targets.set(row.traceId, row.target);
    }
    this.cachedStart = true;
    this.announce();
    this.discovery = run();
    this.discovery.catch(() => this.content?.close());
  }
  private async discover(onProgress?: (agents: readonly r.AgentProgress[]) => void): Promise<void> {
    const fresh = await r.discoverRows(this.agentStates, this.platform, this.redaction.text, () =>
      onProgress?.(r.progressOf(this.agentStates, this.redaction.text))
    );
    if (this.closed) {
      return;
    }
    const gone = [...this.rows.keys()].filter((id) => !fresh.has(id));
    for (const traceId of gone) {
      this.removed.set(traceId, ++this.revision);
      this.targets.delete(traceId);
    }
    const pending: r.LiveRow[] = [];
    const nextRows = new Map<string, r.LiveRow>();
    for (const row of fresh.values()) {
      const old = this.rows.get(row.traceId);
      const summary =
        row.state !== "pending"
          ? undefined
          : old?.state === "ready" && old.size === row.size && old.mtimeMs === row.mtimeMs
            ? old.summary
            : r.currentSummary(this.readIndex((index) => index.get(row.traceId, row.size, row.mtimeMs), undefined));
      const current: r.LiveRow = summary ? { ...r.carryRowFallback(row, old), state: "ready", summary } : row;
      if (current.state === "pending") {
        pending.push(current);
      }
      current.revision = old && r.sameRow(old, current) ? old.revision : ++this.revision;
      this.targets.set(current.traceId, current.target);
      nextRows.set(current.traceId, current);
    }
    this.rows = nextRows;
    this.readIndex((index) => {
      index.remove(gone);
      index.putHeads([...nextRows.values()].filter((row) => row.state !== "failed").map(r.indexHeadOf));
    }, undefined);
    this.announce();
    this.content?.discovered(nextRows);
    this.queue.add(pending);
  }
  private async summarize(row: r.LiveRow): Promise<void> {
    let result: r.SummarizeResult;
    try {
      if (!this.adapterList.some((a) => a.agent === row.target.agent)) {
        throw new Error(`${row.target.agent}: agent is not registered`);
      }
      result = await r.summarizeRow(this.platform, this.adapters, row.target, this.redaction.text);
    } catch (error) {
      result = { ok: false, error: parseReadFailure(errorMessage(error), this.redaction.text, row.target.path) };
    }
    if (this.closed) {
      return;
    }
    const updated: r.LiveRow = result.ok
      ? {
          ...r.withPromptFallback(row, result.prompts),
          state: "ready",
          summary: result.summary,
          revision: ++this.revision
        }
      : { ...row, state: "failed", error: result.error, revision: ++this.revision };
    if (result.ok) {
      this.finished.push({ ...r.indexHeadOf(updated), summary: result.summary, prompts: result.prompts });
    }
    if (this.rows.get(row.traceId) === row) {
      this.rows.set(row.traceId, updated);
    }
    this.flushTimer ??= setTimeout(() => {
      this.flushTimer = undefined;
      this.flush();
    }, FLUSH_MS);
  }
  private flush(): void {
    const batch = this.finished.splice(0);
    if (batch.length > 0) {
      this.readIndex((index) => index.putSummaries(batch), undefined);
    }
    this.announce();
  }
  private announce = (): void => this.onAnnounce?.({ revision: this.revision, pending: this.pendingCount() });
  private search(query: string, rows: r.LiveRow[], content: ContentSearchStatus): string[] {
    const indexed = this.readIndex((index) => index.search(query), undefined);
    const text = query.toLowerCase();
    const matches = new Set([
      ...(indexed ??
        rows
          .filter((row) => row.title?.toLowerCase().includes(text) || row.firstPrompt?.toLowerCase().includes(text))
          .map((row) => row.traceId)),
      ...(content.status === "results" ? content.hits.map((hit) => hit.traceId) : [])
    ]);
    return rows.filter((row) => matches.has(row.traceId)).map((row) => row.traceId);
  }
  private readIndex<T>(read: (index: SessionIndex) => T, fallback: T): T {
    if (!this.index) {
      return fallback;
    }
    try {
      return read(this.index);
    } catch {
      return fallback;
    }
  }
  private agentEntries(): AgentListEntry[] {
    return this.agentStates.map((s) => {
      const count = [...this.rows.values()].filter((row) => row.target.agent === s.adapter.agent).length;
      const roots = s.found.length
        ? s.found
        : s.missing.length
          ? s.missing
          : s.adapter.roots(sessionAdapterHome(s.adapter, { env: this.platform.env, home: this.platform.home }));
      const checked = roots.map(this.redaction.text).join(", ");
      const base = { id: s.adapter.agent, displayName: adapterDisplayName(s.adapter), count };
      return count === 0 && checked ? { ...base, checked } : base;
    });
  }
  private sortedRows = (): r.LiveRow[] => [...this.rows.values()].toSorted((a, b) => b.lastActiveAt - a.lastActiveAt);
  private pendingCount = (): number => [...this.rows.values()].filter((row) => row.state === "pending").length;
}
