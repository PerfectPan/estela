import type { SessionAdapters } from "@rivus/agent-kit/sessions";
import type { ContentSearchStatus, SessionContentHit } from "@rivus/estela-core";
import type { Trace } from "@rivus/estela-kernel";
import type { IndexEvent, SessionIndex } from "../index/index.ts";
import type { ShellPlatform } from "../sessions/load.ts";
import type { HomeRedaction } from "../sessions/redaction.ts";
import type { LiveRow } from "./rows.ts";
import { TraceIds } from "@rivus/estela-core";
import * as z from "zod/mini";
import { loadSession } from "../sessions/load.ts";

type Index = NonNullable<SessionIndex["content"]>;
export type ContentSearchResults = Extract<ContentSearchStatus, { status: "results" }>;
// Why: the kit's summary pass has no event text. A full load can take several times the file size in memory.
const MAX_READ_BYTES = 32 * 1024 * 1024;
const BATCH_MS = 80;
const BATCH_SIZE = 64;
const CONTEXT_CHARS = 48;
const MATCH_CHARS = 80;
const stringOutput = z.string();

/** Redact the whole value before either the index or the preview shortens it, even with ESTELA_REDACT=0. */
function* eventTexts(trace: Trace, redact: HomeRedaction): Iterable<IndexEvent> {
  const ids = new TraceIds(trace, (id) => redact.text(id) === id);
  for (const [position, ev] of trace.events.entries()) {
    if (ev.kind !== "assistant" && ev.kind !== "reasoning" && ev.kind !== "tool_result") {
      continue;
    }
    const raw =
      ev.kind === "assistant"
        ? ev.payload.text
        : ev.kind === "reasoning"
          ? ev.payload.redacted
            ? undefined
            : ev.payload.text
          : ev.payload.output == null
            ? undefined
            : // Why: redact strings inside structured output and then labelled credentials in its JSON spelling.
              (z.safeParse(stringOutput, ev.payload.output).data ?? JSON.stringify(redact.value(ev.payload.output)));
    if (!raw || ids.findEvent(`@e${position}`) !== ev.id) {
      continue;
    }
    const text = redact
      .text(raw)
      .replace(/\p{Cc}/gu, " ")
      .trim();
    if (text) {
      yield { position, kind: ev.kind, ts: ev.ts, offset: ev.source.offset, length: ev.source.length, text };
    }
  }
}

const trimChars = (chars: string[], max: number, lead = false): string =>
  chars.length > max ? (lead ? `…${chars.slice(-max).join("")}` : `${chars.slice(0, max).join("")}…`) : chars.join("");

function excerpt(text: string, needle: RegExp): Pick<SessionContentHit, "before" | "match" | "after"> | undefined {
  const found = needle.exec(text);
  if (!found) {
    return undefined;
  }
  const [start, end, units] = [found.index, found.index + found[0].length, 2 * (CONTEXT_CHARS + 1)];
  return {
    before: trimChars(Array.from(text.slice(Math.max(0, start - units), start)), CONTEXT_CHARS, true),
    match: trimChars(Array.from(found[0]), MATCH_CHARS),
    after: trimChars(Array.from(text.slice(end, end + units)), CONTEXT_CHARS)
  };
}

type SearchLifecycle =
  | { status: "waiting" }
  | { status: "active"; rows: ReadonlyMap<string, LiveRow>; waiting?: LiveRow[] }
  | { status: "stopped" };

export class ContentSearch {
  private readonly index: Index;
  private readonly platform: ShellPlatform;
  private readonly adapters: SessionAdapters | undefined;
  private readonly redact: HomeRedaction;
  private state: SearchLifecycle = { status: "waiting" };
  private batch: Promise<void> | undefined;
  private reading: AbortController | undefined;
  private skipped = 0;
  constructor(index: Index, platform: ShellPlatform, adapters: SessionAdapters | undefined, redact: HomeRedaction) {
    this.index = index;
    this.platform = platform;
    this.adapters = adapters;
    this.redact = redact;
  }
  discovered(rows: ReadonlyMap<string, LiveRow>): void {
    if (this.state.status !== "stopped") {
      this.state = { status: "active", rows };
    }
  }
  close(): void {
    this.state = { status: "stopped" };
    this.reading?.abort();
  }
  private activeState = () => (this.state.status === "active" ? this.state : undefined);
  async search(query: string): Promise<ContentSearchResults> {
    const start = this.activeState();
    if (!start) {
      return { status: "results", hits: [], pending: this.state.status === "waiting", skipped: this.skipped };
    }
    const { rows } = start;
    const waiting = (start.waiting ??= [...rows.values()]
      .filter((r) => r.state !== "failed")
      .sort((a, b) => a.lastActiveAt - b.lastActiveAt));
    if (waiting.length || this.batch) {
      this.batch ??= this.advance(waiting).finally(() => {
        this.batch = undefined;
      });
      await this.batch;
    }
    const hits: SessionContentHit[] = [];
    const needle = new RegExp(RegExp.escape(query), "iu");
    const after = this.activeState();
    if (after) {
      for (const { traceId, size, mtimeMs, text, ...location } of this.index.search(query)) {
        const row = rows.get(traceId);
        if (!row || row.state === "failed" || row.size !== size || row.mtimeMs !== mtimeMs) {
          continue;
        }
        const snippet = excerpt(this.redact.text(text), needle);
        if (snippet) {
          hits.push({ traceId, ...location, ...snippet });
        }
      }
    }
    return { status: "results", hits, pending: Boolean(after?.waiting?.length), skipped: this.skipped };
  }
  private async advance(waiting: LiveRow[]): Promise<void> {
    const until = performance.now() + BATCH_MS;
    let loads = 0;
    while (waiting.length && this.state.status === "active") {
      const row = waiting.pop()!;
      if (row.state === "failed") {
        continue;
      }
      if (row.size > MAX_READ_BYTES) {
        this.skipped++;
        continue;
      }
      try {
        if (this.index.has(row)) {
          continue;
        }
        const controller = (this.reading = new AbortController());
        const trace = await loadSession(row.target, {
          platform: this.platform,
          adapters: this.adapters,
          signal: controller.signal,
          onProgress: (bytes) => {
            if (bytes > MAX_READ_BYTES) {
              controller.abort();
            }
          }
        });
        if (controller.signal.aborted || !this.index.put(row, eventTexts(trace, this.redact))) {
          this.skipped++;
        }
      } catch {
        this.skipped++;
      } finally {
        this.reading = undefined;
      }
      if (++loads >= BATCH_SIZE || performance.now() >= until) {
        break;
      }
    }
  }
}
