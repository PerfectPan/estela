import type { Lane } from "@rivus/agent-kit/transcript";
import { isPlainObject } from "es-toolkit/predicate";
import {
  assertTrace,
  type SkippedEntry,
  type Trace,
  type TraceEvent,
  type TruncatedPath,
  type ViewInfo
} from "../schema/index.ts";
import { cutUtf16, jsonBytes } from "../utils.ts";
import { promptSnapshot } from "./lanes.ts";

export const DEFAULT_MAX_STRING = 4096;
export const VIEW_BUDGET_BYTES = 12 * 1000 * 1000;
const [MIN_STRING, STEP] = [256, 0.75];
const capFor = (max: number | undefined) => Math.max(MIN_STRING, max ?? DEFAULT_MAX_STRING);

function createCapper(max: number) {
  const truncated: TruncatedPath[] = [];
  return {
    truncated,
    cap(v: unknown, path: TruncatedPath): unknown {
      if (typeof v === "string") {
        return v.length <= max ? v : (truncated.push(path), cutUtf16(v, max));
      }
      return Array.isArray(v)
        ? v.map((item, i) => this.cap(item, [...path, i]))
        : isPlainObject(v)
          ? this.record(v, path)
          : v;
    },
    record(obj: Record<string, unknown>, path: TruncatedPath): Record<string, unknown> {
      const [out, taken]: [[string, unknown][], Set<string>] = [[], new Set(Object.keys(obj))];
      for (const [key, item] of Object.entries(obj)) {
        let shown = cutUtf16(key, max);
        if (shown !== key) {
          for (let n = 2, base = shown; taken.has(shown); n++) {
            shown = `${base}#${n}`;
          }
          truncated.push([...path, shown]);
        }
        taken.add(shown);
        out.push([shown, this.cap(item, [...path, shown])]);
      }
      // Why: fromEntries keeps a `__proto__` key as an own property instead of mutating the prototype.
      return Object.fromEntries(out);
    }
  };
}

type SameAs = Map<string, { systemPromptSameAs?: string; toolsSameAs?: string }>;

function repeatedSnapshots(events: readonly TraceEvent[]): SameAs {
  const [sameAs, prompts, toolLists]: [SameAs, Map<string, string>, Map<string, string>] = [
    new Map(),
    new Map(),
    new Map()
  ];
  const dedup = (m: Map<string, string>, k: string, id: string) => m.get(k) ?? (m.set(k, id), undefined);
  for (const e of events) {
    const snap = promptSnapshot(e);
    if (!snap) {
      continue;
    }
    const systemPromptSameAs = snap.systemPrompt ? dedup(prompts, snap.systemPrompt, e.id) : undefined;
    const toolsSameAs = snap.tools?.length ? dedup(toolLists, JSON.stringify(snap.tools), e.id) : undefined;
    if (systemPromptSameAs || toolsSameAs) {
      sameAs.set(e.id, { ...(systemPromptSameAs && { systemPromptSameAs }), ...(toolsSameAs && { toolsSameAs }) });
    }
  }
  return sameAs;
}

function capEvent(e: TraceEvent, max: number, fileIndex: (f: string) => string, sameAs: SameAs): unknown {
  const capper = createCapper(max);
  const { $truncated: _p, ...rest }: Record<string, unknown> = e.payload;
  const same = sameAs.get(e.id);
  if (same?.systemPromptSameAs) {
    delete rest.systemPrompt;
    capper.truncated.push(["systemPrompt"]);
  }
  if (same?.toolsSameAs) {
    delete rest.tools;
    capper.truncated.push(["tools"]);
  }
  const payload: Record<string, unknown> = { ...capper.record(rest, []), ...same };
  if (capper.truncated.length) {
    payload.$truncated = capper.truncated;
  }
  const { original: _o, ...fields } = e;
  return { ...fields, payload, source: { ...e.source, file: fileIndex(e.source.file) } };
}

function groupSkipped(skipped: readonly SkippedEntry[], max: number): SkippedEntry[] {
  const groups = new Map<string, SkippedEntry>();
  for (const { file, line, reason, count = 1 } of skipped) {
    const key = `${file}\0${reason}`;
    const g = groups.get(key);
    if (g) {
      g.count = (g.count ?? 1) + count;
    } else {
      groups.set(key, { file, line, reason: cutUtf16(reason, max), count });
    }
  }
  return [...groups.values()];
}

const capLane = (l: Lane, max: number): Lane => ({
  ...l,
  ...(l.title && l.title.length > max && { title: cutUtf16(l.title, max) }),
  ...(l.systemPrompt && l.systemPrompt.length > max && { systemPrompt: cutUtf16(l.systemPrompt, max) })
});

function draftView(trace: Trace, max: number): { [field: string]: unknown; view: ViewInfo } {
  const capper = createCapper(max);
  const { $truncated: _p, ...rest } = trace.session;
  const session = capper.record(rest, []);
  if (capper.truncated.length) {
    session.$truncated = capper.truncated;
  }
  const files = new Map<string, string>();
  const fileIndex = (f: string) => files.get(f) ?? (files.set(f, String(files.size)), String(files.size - 1));
  const { view: _v, ...base } = trace;
  const sameAs = repeatedSnapshots(trace.events);
  return {
    ...base,
    session,
    agents: trace.agents.map((l) => capLane(l, max)),
    events: trace.events.map((e) => capEvent(e, max, fileIndex, sameAs)),
    skipped: groupSkipped(trace.skipped, max),
    sourceFiles: [...files.keys()],
    view: { fitted: false, maxString: max }
  };
}

export function toView(trace: Trace, opts?: { maxString?: number }): Trace {
  const draft = draftView(trace, capFor(opts?.maxString));
  assertTrace(draft, "toView");
  return draft;
}

export function capStrings(value: unknown, max: number): { value: unknown; truncated: TruncatedPath[] } {
  const capper = createCapper(Math.max(1, Math.floor(max)));
  return { value: capper.cap(value, []), truncated: capper.truncated };
}

export type FittedView = { trace: Trace; bytes: number };

export function fitView(trace: Trace, opts?: { maxString?: number; maxBytes?: number }): FittedView {
  const budget = opts?.maxBytes ?? VIEW_BUDGET_BYTES;
  for (let max = capFor(opts?.maxString); ; max = Math.max(MIN_STRING, Math.floor(max * STEP))) {
    const draft = draftView(trace, max);
    draft.view = { fitted: true, maxString: max, budgetBytes: budget, withinBudget: true };
    const bytes = jsonBytes(draft);
    if (bytes <= budget || max <= MIN_STRING) {
      const withinBudget = bytes <= budget;
      if (!withinBudget) {
        draft.view = { fitted: true, maxString: max, budgetBytes: budget, withinBudget: false };
      }
      assertTrace(draft, "fitView");
      // Why: `false` is one byte longer than `true` in serialized JSON.
      return { trace: draft, bytes: withinBudget ? bytes : bytes + 1 };
    }
  }
}
