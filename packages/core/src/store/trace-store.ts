import type { FittedView, ReconstructResult, Trace, TraceEvent } from "@rivus/estela-kernel";
import type { TraceIds } from "../trace/ids.ts";
import type { TraceRefreshResult, TraceViewAppend } from "../trace/view-delta.ts";
import * as t from "./types.ts";
import { fitView, fold, reconstruct, summaryOf } from "@rivus/estela-kernel";
import { viewAppendSince } from "../trace/view-delta.ts";
import * as c from "./cache.ts";
import { checkedOriginal, watchStampsMatch } from "./source-check.ts";

export type { ExpectedFileStamp, ExpectedSnapshot, FileStamp } from "./source-check.ts";
export type { TraceRefreshResult, TraceRefreshUpdate, TraceViewAppend } from "../trace/view-delta.ts";
export type * from "./types.ts";
export { LoadCancelledError, SnapshotChangedError } from "./cache.ts";
export const CURRENT_TRACE_ID = "current";
const READ_BATCH = 32;

export class TraceStore {
  private readonly deps: t.TraceStoreDeps;
  private readonly idsOf = c.createIdCache();
  private readonly indexOf = new WeakMap<Trace, Map<string, TraceEvent>>();
  private readonly state: ReturnType<typeof c.createStoreState>;
  private readonly owners = new WeakMap<object, { key: string; handle: t.LoadHandle }>();
  private readonly generations = new WeakMap<object, number>();
  constructor(deps: t.TraceStoreDeps) {
    this.deps = deps;
    this.state = c.createStoreState(
      deps,
      (id, e) => this.ensureView(id, e),
      (e) => this.scrub(e)
    );
  }
  cachedKeys = (): string[] => this.state.cachedKeys();
  viewLimits = (): Pick<t.LoadedEvents, "maxString" | "log"> => ({
    maxString: this.deps.maxString,
    log: this.deps.log
  });
  withTrace = <T>(traceId: string, read: (trace: Trace) => T): Promise<T> =>
    this.guard(async () => read((await this.entryFor(traceId)).trace));
  view = (traceId: string, owner?: object): Promise<t.TraceViewResult> =>
    this.guard(async () => this.fullView(traceId, await this.entryFor(traceId, owner)));
  refresh = (traceId: string, signal?: AbortSignal): Promise<TraceRefreshResult> =>
    this.guard(async () => this.state.refresh(traceId, await this.resolveOrThrow(traceId), signal));
  seed = async (session: t.ResolvedSession, loaded: t.LoadedTrace): Promise<void> => {
    this.state.commit(await this.state.of(session, loaded));
  };
  async open(traceId: string, owner?: object): Promise<t.LoadHandle> {
    const gen = owner ? (this.generations.get(owner) ?? 0) + 1 : 0;
    if (owner) {
      this.generations.set(owner, gen);
    }
    const current = (): boolean => !owner || this.generations.get(owner) === gen;
    const drop = (h?: t.LoadHandle): void => {
      if (h && !h.cached) {
        h.release();
      }
    };
    return this.guard(async () => {
      const session = await this.resolveOrThrow(traceId);
      const handle = await this.state.hold(traceId, session, current);
      if (!owner) {
        return handle;
      }
      if (!current()) {
        drop(handle);
        throw new c.LoadCancelledError(traceId);
      }
      drop(this.owners.get(owner)?.handle);
      if (handle.cached) {
        this.owners.delete(owner);
      } else {
        this.owners.set(owner, { key: session.key, handle });
        const forget = (): void => {
          if (this.owners.get(owner)?.handle === handle) {
            this.owners.delete(owner);
          }
        };
        handle.done.then(forget, forget);
      }
      return handle;
    });
  }
  viewSince = (traceId: string, sinceTraceId: string, owner?: object): Promise<t.TraceViewResult | TraceViewAppend> =>
    this.guard(async () => {
      const entry = await this.entryFor(traceId, owner);
      const full = this.fullView(traceId, entry);
      const prevSession = await this.deps.resolve(sinceTraceId);
      const prev = prevSession ? this.state.peek(prevSession.key) : undefined;
      return (
        (prev?.view
          ? viewAppendSince(c.snapshotOf(prev, prev.view), c.snapshotOf(entry, entry.view!), {
              traceId,
              baseRevision: prev.revision,
              nextRevision: entry.revision,
              summary: full.summary
            })
          : undefined) ?? full
      );
    });
  watchedTarget = (traceId: string): Promise<t.WatchedTarget> =>
    this.guard(async () => {
      const s = await this.resolveOrThrow(traceId);
      const entry = this.state.peek(s.key);
      return {
        key: s.key,
        targetPath: s.target.path,
        agent: s.target.agent ?? entry?.trace.agent,
        files: c.watchedFilesOf(s.target.path, entry),
        unavailableLanes: c.unavailableLanesOf(entry),
        revision: entry?.revision ?? 0
      };
    });
  async isStale(traceId: string): Promise<boolean> {
    const s = await this.deps.resolve(traceId);
    const entry = s ? this.state.peek(s.key) : undefined;
    return s ? (entry ? !(await watchStampsMatch(this.deps.fs, entry.watchStamps)) : true) : false;
  }
  event = (traceId: string, id: string, read: t.EventRead = {}): Promise<t.EventDetail> =>
    this.guard(async () => {
      const entry =
        read.revision !== undefined
          ? this.state.get((await this.resolveOrThrow(traceId)).key)
          : await this.entryFor(traceId, read.owner);
      if (!entry || (read.revision !== undefined && entry.revision !== read.revision)) {
        throw new c.SnapshotChangedError(
          traceId,
          "the session changed since this snapshot; resume live follow or reload to inspect the original record"
        );
      }
      const ids = this.idsOf(entry.trace, read.redact ?? this.deps.redact);
      const detail = await this.detail(traceId, entry, id, ids);
      return this.show(ids?.eventShown(detail) ?? detail);
    });
  async withEvents<T>(traceId: string, run: (loaded: t.LoadedEvents) => Promise<T>, owner?: object): Promise<T> {
    const entry = await this.guard(() => this.entryFor(traceId, owner));
    entry.pinned += 1;
    try {
      let attempt: Promise<Trace | undefined> | undefined;
      const reload = () =>
        (attempt ??= this.guard(() => c.reloadShared(entry, () => this.loadAgain(entry))).catch(() => undefined));
      const whole = (id: string) => this.guard(() => this.detail(traceId, entry, id));
      const read = async (ids: readonly string[]): Promise<t.EventDetail[]> => {
        if (entry.storage.kind === "canonical") {
          return Promise.all(ids.map(whole));
        }
        const trace = entry.storage.kind === "compressed" ? await reload() : undefined;
        const one = (id: string) =>
          trace === undefined ? whole(id) : this.guard(async () => c.compressedDetail(entry, trace, id, traceId));
        const out: t.EventDetail[] = [];
        for (let i = 0; i < ids.length; i += READ_BATCH) {
          out.push(...(await Promise.all(ids.slice(i, i + READ_BATCH).map(one))));
        }
        return out;
      };
      return await run({ trace: entry.trace, read, ...this.viewLimits() });
    } finally {
      if (--entry.pinned === 0) {
        entry.reload = undefined;
        if (entry.detached) {
          entry.evicted.abort();
        }
      }
    }
  }
  reconstruct = (traceId: string, eventId: string, owner?: object): Promise<ReconstructResult> =>
    this.guard(async () => {
      const entry = await this.entryFor(traceId, owner);
      const ids = this.idsOf(entry.trace, this.deps.redact);
      const recorded = this.recorded(eventId, ids);
      if (recorded === undefined) {
        return this.show({ eventId, completeness: "unavailable", unavailable: ["event"] });
      }
      const surface = reconstruct(entry.trace, recorded);
      return this.show(ids?.surface(surface) ?? surface);
    });
  fromLoaded(loaded: Trace, ids: readonly string[]): t.EventDetail[] {
    const index = c.getOr(this.indexOf, loaded, () => new Map(loaded.events.map((e) => [e.id, e])));
    return ids.map((id) => {
      const ev = index.get(id) ?? c.fail(this.show(`no event ${id}`));
      return { ...ev, originalStatus: "available", original: ev.original };
    });
  }
  private ensureView(traceId: string, entry: c.TraceEntry): FittedView {
    if (!entry.view) {
      const ids = this.idsOf(entry.trace, this.deps.redact);
      entry.view = fitView(this.show(ids?.shown(entry.trace) ?? entry.trace), {
        maxString: this.deps.maxString,
        maxBytes: t.VIEW_BYTES
      });
      if (entry.view.trace.view?.fitted && !entry.view.trace.view.withinBudget) {
        this.deps.log?.(
          `view of ${traceId} is ${entry.view.bytes} bytes at the 256-character floor, over the ${t.VIEW_BYTES}-byte budget`
        );
      }
    }
    return entry.view;
  }
  private fullView(traceId: string, entry: c.TraceEntry): t.TraceViewResult {
    const f = this.ensureView(traceId, entry);
    const summary = summaryOf(fold(entry.trace));
    return { kind: "full", traceId, trace: f.trace, summary, bytes: f.bytes, revision: entry.revision };
  }
  private recorded = (shown: string, ids: TraceIds | undefined): string | undefined =>
    ids?.isShown(shown) ? ids.findEvent(shown) : shown;
  private show = <T>(value: T): T => (this.deps.redact ? this.deps.redact.value(value) : value);
  private scrub(error: unknown): Error {
    if (error instanceof c.LoadCancelledError || error instanceof c.SnapshotChangedError) {
      return error;
    }
    const out = new Error(this.show(error instanceof Error ? error.message : String(error)));
    return Object.assign(out, error instanceof Error ? { name: error.name } : {});
  }
  private async guard<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw this.scrub(error);
    }
  }
  private resolveOrThrow = async (traceId: string): Promise<t.ResolvedSession> =>
    (await this.deps.resolve(traceId)) ?? c.fail(`unknown trace id: ${traceId}`);
  private async entryFor(traceId: string, owner?: object): Promise<c.TraceEntry> {
    const session = await this.resolveOrThrow(traceId);
    const cached = this.state.get(session.key);
    if (cached) {
      return cached;
    }
    const owned = owner ? this.owners.get(owner) : undefined;
    if (owned?.key === session.key && !owned.handle.cached) {
      await owned.handle.done;
    } else {
      const handle = await this.state.hold(traceId, session);
      if (!handle.cached) {
        await handle.done.finally(() => handle.release());
      }
    }
    return this.state.get(session.key) ?? c.fail(`${traceId} was evicted before it could be read`);
  }
  private loadAgain = (entry: c.TraceEntry): Promise<t.LoadedTrace> =>
    this.deps.load(entry.session, { signal: entry.evicted.signal, onProgress: () => {} });
  private async detail(traceId: string, entry: c.TraceEntry, shown: string, ids?: TraceIds): Promise<t.EventDetail> {
    const recorded = this.recorded(shown, ids);
    const index =
      (recorded === undefined ? undefined : entry.byId.get(recorded)) ?? c.fail(`no event ${shown} in ${traceId}`);
    const ev = entry.trace.events[index]!;
    if (entry.storage.kind === "canonical") {
      const reloaded = await c.reloadShared(entry, () => this.loadAgain(entry));
      return { ...ev, originalStatus: "available", original: c.matchingEvent(reloaded, index, ev.id)?.original };
    }
    const checked = await checkedOriginal(
      this.deps.fs,
      this.deps.readOriginal,
      ev,
      entry.storage.stamps.get(ev.source.file),
      entry.prints[index]!
    );
    return checked.status === "unavailable"
      ? { ...ev, originalStatus: "unavailable", reason: checked.reason }
      : { ...ev, originalStatus: "available", original: checked.original };
  }
}
