import {
  SESSIONS_STATE,
  type AgentListEntry,
  type ListSessionsQuery,
  type ListSessionsResult,
  type SessionContentHit,
  type SessionListRow,
  type SessionsSignal
} from "@rivus/estela-core";
import { compact } from "@rivus/estela-kernel";
import { batch, createSignal, onCleanup } from "solid-js";
import { messageOf } from "@/lib/event-text.ts";
import { scopedClient } from "./client.ts";

const NEXT_BATCH_MS = 150;
const listSessions = async (query: ListSessionsQuery): Promise<ListSessionsResult> =>
  (await scopedClient()).rpc.call("list-sessions", query);

export function createSessionStore() {
  const [agents, setAgents] = createSignal<AgentListEntry[]>([]);
  const [rows, setRows] = createSignal<SessionListRow[]>([]);
  const [pending, setPending] = createSignal(0);
  const [pricesVersion, setPricesVersion] = createSignal<string>();
  const [loaded, setLoaded] = createSignal(false);
  const [error, setError] = createSignal<string>();
  const [matches, setMatches] = createSignal<ReadonlySet<string>>();
  const [contentEnabled, setContentEnabled] = createSignal(false);
  const [hits, setHits] = createSignal<ReadonlyMap<string, SessionContentHit>>(new Map());
  const [searching, setSearching] = createSignal(false);
  const [skipped, setSkipped] = createSignal(0);
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let revision: number | undefined;
  let [inflight, again, wanted, query, searchSeq] = [false, false, [] as string[], "", 0];
  const lifetime = new AbortController();
  const cleanups: (() => void)[] = [];
  const fail = (reason: unknown) => setError(messageOf(reason));

  function apply(result: ListSessionsResult): void {
    if (revision !== undefined && result.revision < revision) {
      return;
    }
    revision = result.revision;
    batch(() => {
      setContentEnabled(result.content.status !== "disabled");
      setAgents(result.agents);
      setPending(result.pending);
      setPricesVersion(result.pricesVersion);
      if (result.complete) {
        setRows(result.rows);
      } else if (result.rows.length > 0 || result.removed.length > 0) {
        const [changed, gone] = [new Map(result.rows.map((r) => [r.traceId, r])), new Set(result.removed)];
        const next = rows()
          .filter((r) => !gone.has(r.traceId))
          .map((r) => changed.get(r.traceId) ?? r);
        const known = new Set(next.map((r) => r.traceId));
        for (const r of result.rows) {
          if (!known.has(r.traceId)) {
            next.push(r);
          }
        }
        next.sort((a, b) => b.lastActiveAt - a.lastActiveAt);
        setRows(next);
      }
      setError(undefined);
      setLoaded(true);
    });
  }

  async function runSearch(): Promise<void> {
    clearTimeout(searchTimer);
    searchTimer = undefined;
    const [seq, text] = [++searchSeq, query];
    try {
      const result = await listSessions(revision === undefined ? { query: text } : { query: text, since: revision });
      if (seq !== searchSeq || lifetime.signal.aborted || text !== query) {
        return;
      }
      const res = result.content.status === "results" ? result.content : undefined;
      batch(() => {
        apply(result);
        setMatches(new Set(result.matches ?? []));
        setHits(new Map(res?.hits.map((h) => [h.traceId, h])));
        setSearching(!!res?.pending);
        setSkipped(res?.skipped ?? 0);
      });
      if (res?.pending && seq === searchSeq) {
        searchTimer = setTimeout(() => void runSearch(), NEXT_BATCH_MS);
      }
    } catch (reason) {
      if (seq === searchSeq && !lifetime.signal.aborted) {
        fail(reason);
        setSearching(false);
      }
    }
  }

  async function refresh(): Promise<void> {
    if (inflight) {
      again = true;
      return;
    }
    inflight = true;
    const before = revision;
    try {
      const first = wanted;
      wanted = [];
      const req: ListSessionsQuery = compact({
        since: revision,
        first: first.length ? first : undefined
      });
      const result = await listSessions(req);
      if (!lifetime.signal.aborted) {
        apply(result);
      }
      if (query && revision !== before && !searchTimer && !lifetime.signal.aborted) {
        void runSearch();
      }
    } catch (reason) {
      fail(reason);
    } finally {
      inflight = false;
      if (again && !lifetime.signal.aborted) {
        again = false;
        void refresh();
      }
    }
  }

  function search(text: string, delay = 0): void {
    const next = text.trim();
    clearTimeout(searchTimer);
    searchTimer = undefined;
    searchSeq++;
    if (next !== query) {
      query = next;
      batch(() => {
        setMatches(query ? new Set<string>() : undefined);
        setHits(new Map());
        setSkipped(0);
        setSearching(!!query);
      });
    }
    if (query) {
      if (delay) {
        searchTimer = setTimeout(() => void runSearch(), delay);
      } else {
        void runSearch();
      }
    }
  }

  void refresh();
  void (async () => {
    try {
      const state = await (
        await scopedClient()
      ).rpc.sharedState<SessionsSignal>(SESSIONS_STATE, { initialValue: { revision: 0, pending: 0 } });
      const changed = (sig: SessionsSignal) => {
        if (revision === undefined || sig.revision > revision) {
          void refresh();
        }
      };
      const off = state.on("updated", changed);
      changed(state.value());
      if (lifetime.signal.aborted) {
        off();
      } else {
        cleanups.push(off);
      }
    } catch {
      // Pending poll still fills rows in.
    }
  })();

  onCleanup(() => {
    searchSeq++;
    lifetime.abort();
    clearTimeout(searchTimer);
    cleanups.splice(0).forEach((fn) => fn());
  });

  return {
    agents,
    rows,
    pending,
    pricesVersion,
    loaded,
    error,
    contentEnabled,
    hits,
    searching,
    skipped,
    matches,
    search,
    prioritize: (traceIds: string[]) => ((wanted = traceIds), void refresh())
  };
}

type SessionStore = ReturnType<typeof createSessionStore>;
export type PickerCatalog = Pick<SessionStore, "agents" | "rows" | "error" | "loaded">;
