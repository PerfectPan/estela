import type { SessionSummary } from "@rivus/agent-kit/transcript";
import type { Trace } from "@rivus/estela-kernel";
import type { EventDetail, TraceRedaction, TraceStore } from "../store/trace-store.ts";
import { fitView, fold, jsonBytes, summaryOf } from "@rivus/estela-kernel";
import { withoutOriginals } from "../store/cache.ts";
import { VIEW_BYTES } from "../store/types.ts";
import { TraceIds } from "../trace/ids.ts";

export const REPORT_MAX_EVENTS = 2000;
export const REPORT_MAX_BYTES = 20 * 1000 * 1000;
export const REPORT_LOCALES = ["en", "zh-CN"] as const;
export type ReportLocale = (typeof REPORT_LOCALES)[number];
export type ReportTrace = {
  trace: Trace;
  summary: SessionSummary;
  events: EventDetail[];
  total: number;
  truncated: boolean;
  locale?: ReportLocale;
};
export type ReportInput = {
  trace: Trace;
  full: (ids: readonly string[]) => Promise<EventDetail[]>;
  redact: TraceRedaction;
  locale?: ReportLocale;
  maxEvents?: number;
  maxBytes?: number;
  maxString?: number;
  log?: (line: string) => void;
};
export type ReportSettings = Pick<ReportInput, "redact"> &
  Partial<Pick<ReportInput, "locale" | "maxEvents" | "maxBytes">>;

export async function buildReport(input: ReportInput): Promise<ReportTrace> {
  const [maxEvents, maxBytes] = [input.maxEvents ?? REPORT_MAX_EVENTS, input.maxBytes ?? REPORT_MAX_BYTES];
  const ids = new TraceIds(input.trace, (id) => input.redact.text(id) === id);
  const view = fitView(input.redact.value(ids.shown(withoutOriginals(input.trace))), {
    maxString: input.maxString,
    maxBytes: VIEW_BYTES
  });
  if (view.trace.view?.fitted && !view.trace.view.withinBudget) {
    input.log?.(`a report view is ${view.bytes} bytes at the 256-character floor, over the ${VIEW_BYTES}-byte budget`);
  }
  const asked = view.trace.events.map((e) => ids.findEvent(e.id) ?? e.id);
  const events: EventDetail[] = [];
  let [eventBytes, full] = [0, false];
  for (let start = 0; start < asked.length && !full && events.length < maxEvents; start += 250) {
    for (const ev of await input.full(asked.slice(start, Math.min(start + 250, maxEvents)))) {
      const redacted = input.redact.value(ids.eventShown(ev));
      const bytes = jsonBytes(redacted) + (events.length > 0 ? 1 : 0);
      if (eventBytes + bytes > maxBytes) {
        full = true;
        break;
      }
      events.push(redacted);
      eventBytes += bytes;
    }
  }
  const summary = input.redact.value(summaryOf(fold(input.trace)));
  const truncated = events.length < asked.length;
  return { trace: view.trace, summary, events, total: asked.length, truncated, locale: input.locale };
}

export const loadedReport = (store: TraceStore, traceId: string, input: ReportSettings): Promise<ReportTrace> =>
  store.withEvents(traceId, (loaded) => buildReport({ ...loaded, ...input, trace: loaded.trace, full: loaded.read }));
