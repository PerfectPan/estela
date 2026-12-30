import type { JSX } from "solid-js";
import { createEffect, createMemo, createResource, createSignal, on, Show } from "solid-js";
import { dur, tps } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { priceVersionText, requestCostDetail, requestCostText } from "@/lib/cost-text.ts";
import { exitCode, isShortened, messageOf, toolName } from "@/lib/event-text.ts";
import * as fmt from "@/lib/format.ts";
import type { Entry } from "@/workspace/model/ledger-model.ts";
import type { SessionEvent } from "../model/load-session.ts";
import { INSPECTOR_TABS, type InspectorTab, type WorkspaceState } from "../model/workspace-state.ts";
import { ContextCompare } from "./context-compare.tsx";
import { entryKind, InspectorHeader, inspectorPanelId, inspectorTabId } from "./inspector-header.tsx";
import { ModelSaw } from "./model-saw.tsx";
import { RawRecordsBody } from "./raw-records-body.tsx";
import { createEventCache, inputText, outputText, rawFetchKey, TextView } from "./text-view.tsx";

const entryOrd = (e: Entry) => (e.type === "event" || e.type === "subagent" ? e.ordinal || undefined : undefined);
type FetchSpec = { readonly id: string; readonly key: string };
const sameSpecs = (a?: readonly FetchSpec[], b?: readonly FetchSpec[]) =>
  a === b || (Boolean(a && b && a.length === b.length) && a!.every((item, i) => item.key === b![i]!.key));

const S = {
  aside: "flex shrink-0 flex-col border-t border-border bg-secondary @[760px]:border-t-0 @[760px]:border-l",
  expanded: "h-[52%] min-h-[200px] max-h-[65%] @[760px]:h-auto @[760px]:min-h-0 @[760px]:max-h-none",
  empty: "m-0 px-4 py-2.5 text-[12.5px] text-subtle @[760px]:px-[22px] @[760px]:py-5 @[760px]:text-[13px]",
  notice: "m-0 rounded-md border border-input px-2.5 py-1.5 text-[12px] text-muted-foreground"
} as const;

function createInspectorFetcher(s: WorkspaceState) {
  let [cacheTraceId, cacheGen] = [s.session().traceId, s.session().resetGen ?? 0];
  const makeCache = () =>
    createEventCache<SessionEvent, FetchSpec>(
      (spec) => s.session().event(spec.id),
      undefined,
      (x) => x.key
    );
  let cache = makeCache();
  const fetchEvent = (spec: FetchSpec): Promise<SessionEvent> => {
    const sess = s.session();
    const g = sess.resetGen ?? 0;
    if (sess.traceId !== cacheTraceId || g !== cacheGen) {
      [cacheTraceId, cacheGen, cache] = [sess.traceId, g, makeCache()];
    }
    return cache(spec);
  };
  const specOf = (id: string): FetchSpec => {
    const sess = s.session();
    const g = sess.resetGen ?? 0;
    const cur = s.model().byId.get(id);
    if (!cur) {
      return { id, key: JSON.stringify([id, sess.traceId, g]) };
    }
    const file = sess.trace.sourceFiles?.[Number(cur.source.file)] ?? cur.source.file;
    const { line, offset, length } = cur.source;
    return { id, key: JSON.stringify([id, sess.traceId, g, file, line, offset, length, isShortened(cur) ? 1 : 0]) };
  };
  return { fetchEvent, specOf };
}

function inspectorMeta(
  s: WorkspaceState,
  primaryId: string | undefined,
  resultId: string | undefined,
  reqCost: ReturnType<WorkspaceState["cost"]>["requests"] extends ReadonlyMap<string, infer C> ? C | undefined : never,
  start: number
): string[] {
  const m = s.model();
  const e = m.byId.get(primaryId ?? "");
  if (!e) {
    return [];
  }
  const req = m.requests.get(e.id)?.entry;
  if (req) {
    const fin = e.kind === "request" ? e.payload.finishReason : undefined;
    return [
      req.model ?? "",
      req.inputTokens !== undefined ? t("inspector.inTokens", { value: fmt.formatTokens(req.inputTokens) }) : "",
      req.outputTokens !== undefined ? t("inspector.outTokens", { value: fmt.formatTokens(req.outputTokens) }) : "",
      req.durationMs !== undefined ? dur(req.durationMs) : "",
      req.tokensPerSecond !== undefined ? tps(req.tokensPerSecond) : "",
      fin ? t("common.finishReason", { reason: fin }) : "",
      reqCost?.kind === "priced" ? requestCostText(reqCost) : ""
    ].filter(Boolean);
  }
  const at = fmt.elapsedFrom(e.ts, start);
  if (e.kind === "tool_call") {
    const code = exitCode(m.byId.get(resultId ?? ""));
    return [toolName(e), code !== undefined ? t("ledger.exit", { code }) : "", at].filter(Boolean);
  }
  return [at].filter(Boolean);
}

export function Inspector(props: { state: WorkspaceState; start: number; embedded?: boolean }) {
  const s = props.state;
  const tab = s.tab;
  const [visited, setVisited] = createSignal<ReadonlySet<InspectorTab>>(new Set([tab()]));
  createEffect(() => {
    if (!visited().has(tab())) {
      setVisited(new Set([...visited(), tab()]));
    }
  });

  const { fetchEvent, specOf } = createInspectorFetcher(s);

  const tablist = fmt.elRef<HTMLDivElement>();
  const scroller = fmt.elRef<HTMLDivElement>();
  function onTabKey(e: KeyboardEvent): void {
    const at = INSPECTOR_TABS.indexOf(tab());
    const n = INSPECTOR_TABS.length;
    const next =
      e.key === "ArrowRight"
        ? (at + 1) % n
        : e.key === "ArrowLeft"
          ? (at + n - 1) % n
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? n - 1
              : -1;
    if (next < 0) {
      return;
    }
    e.preventDefault();
    const id = INSPECTOR_TABS[next]!;
    s.setTab(id);
    tablist.el?.querySelector<HTMLElement>(`#${inspectorTabId(id)}`)?.focus();
  }

  const entry = () => s.selectedEntry();
  const primaryId = s.selectedEventId;
  const resultId = () => {
    const cur = entry();
    return cur && (cur.type === "event" || cur.type === "subagent") ? cur.resultId : undefined;
  };
  const ids = createMemo(() => [primaryId(), resultId()].filter((id): id is string => id !== undefined));
  const shortenedIds = createMemo(() => ids().filter((id) => isShortened(s.model().byId.get(id))));
  const fullSrc = createMemo(() => (shortenedIds().length ? shortenedIds().map(specOf) : undefined), undefined, {
    equals: sameSpecs
  });
  const [full] = createResource(
    fullSrc,
    async (specs) => new Map((await Promise.all(specs.map(fetchEvent))).map((e) => [e.id, e]))
  );
  const rawSrc = createMemo(
    () => {
      const specs = ids().map(specOf);
      return rawFetchKey(
        tab(),
        specs.map((x) => x.key)
      )
        ? specs
        : undefined;
    },
    undefined,
    { equals: sameSpecs }
  );
  const [raw] = createResource(rawSrc, (specs) => Promise.all(specs.map(fetchEvent)));
  const lookup = (id: string) => (full.state === "ready" ? full().get(id) : undefined) ?? s.model().byId.get(id);
  const primary = () => (primaryId() ? lookup(primaryId()!) : undefined);
  const result = () => (resultId() ? lookup(resultId()!) : undefined);
  const input = createMemo(() => (entry() ? inputText(entry()!, primary(), lookup) : ""));
  const output = createMemo(() => (entry() ? outputText(entry()!, primary(), result(), s.model(), lookup) : ""));
  const inMatch = () => (primary()?.kind === "tool_result" ? undefined : s.search.matchFor(primaryId()));
  const outMatch = () => s.search.matchFor(resultId() ?? (primary()?.kind === "tool_result" ? primaryId() : undefined));

  createEffect(
    on(
      () => [s.revealCount(), full.state] as const,
      () => {
        if (!s.search.current()) {
          return;
        }
        queueMicrotask(() => {
          const hit = tab() === "input" ? inMatch() : tab() === "output" ? outMatch() : undefined;
          const el = scroller.el;
          const mark =
            hit && hit === s.search.current() && el?.isConnected
              ? el.querySelector("[role=tabpanel]:not([hidden]) mark")
              : null;
          if (mark && el) {
            el.scrollTop += mark.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 3;
          }
        });
      }
    )
  );

  const title = () => {
    const cur = entry();
    return cur ? `${t(`inspector.titles.${entryKind(cur)}`)}${entryOrd(cur) ? ` #${entryOrd(cur)}` : ""}` : "";
  };
  const reqCost = createMemo(() => s.cost().requests.get(primaryId() ?? ""));
  const costLine = createMemo(() => {
    const c = reqCost();
    return c
      ? [
          ...(c.kind === "priced" ? requestCostDetail(c) : [requestCostText(c), ...requestCostDetail(c)]),
          priceVersionText(s.cost().version)
        ]
      : undefined;
  });
  const meta = createMemo(() => inspectorMeta(s, primaryId(), resultId(), reqCost(), props.start));
  const notice = () =>
    !shortenedIds().length
      ? undefined
      : full.state === "errored"
        ? t("inspector.shortenedFailed", { reason: messageOf(full.error) })
        : full.state !== "ready"
          ? t("inspector.shortenedLoading")
          : [...full().values()].some((e) => e.originalStatus === "not-in-report")
            ? t("report.fullNotIncluded")
            : t("inspector.shortenedLoaded");
  const srcOf = (e: SessionEvent) =>
    `${s.session().trace.sourceFiles?.[Number(e.source.file)] ?? e.source.file}:${e.source.line}`;
  const panel = (id: InspectorTab, body: () => JSX.Element) => (
    <div
      id={inspectorPanelId(id)}
      role="tabpanel"
      aria-labelledby={inspectorTabId(id)}
      hidden={tab() !== id}
      class="flex flex-col gap-3"
    >
      <Show when={visited().has(id)}>{body()}</Show>
    </div>
  );
  const noteEl = () =>
    notice() && (
      <p class={S.notice} data-testid="shortened-notice">
        {notice()}
      </p>
    );
  const asideCls = () => {
    const width = props.embedded
      ? "@[760px]:w-[var(--inspector-w,clamp(340px,38%,470px))] @[760px]:max-w-[70%]"
      : "@[760px]:w-[var(--inspector-w,470px)] @[760px]:max-w-[70%]";
    return fmt.cx(S.aside, "w-full", width, entry() ? S.expanded : "@[760px]:h-auto");
  };
  const scrollCls = () => {
    const pad = props.embedded ? "pt-4 pb-6" : "py-4";
    return fmt.cx("min-h-0 flex-1 overflow-y-auto px-4 @[760px]:px-[22px]", pad);
  };

  return (
    <aside class={asideCls()} aria-label={t("inspector.label")} data-testid="inspector">
      <Show when={entry()} fallback={<p class={S.empty}>{t("inspector.empty")}</p>}>
        {(cur) => (
          <>
            <InspectorHeader
              entry={cur()}
              title={title()}
              meta={meta()}
              costLine={costLine()}
              costVersion={s.cost().version}
              tab={tab()}
              tablistRef={tablist.set}
              onTabKey={onTabKey}
              onSelectTab={s.setTab}
              onClose={() => s.select(undefined)}
            />
            <div ref={scroller.set} class={scrollCls()}>
              {panel("input", () => (
                <>
                  {noteEl()}
                  <TextView text={input() || t("inspector.noInput")} muted={!input()} match={inMatch()} />
                </>
              ))}
              {panel("output", () => (
                <>
                  {noteEl()}
                  <TextView text={output() || t("inspector.noOutput")} muted={!output()} match={outMatch()} />
                </>
              ))}
              {panel("model", () => (
                <Show when={primaryId()} keyed>
                  {(id) => <ModelSaw state={s} eventId={id} />}
                </Show>
              ))}
              {panel("compare", () => (
                <Show when={primaryId()} keyed>
                  {(id) => <ContextCompare state={s} eventId={id} />}
                </Show>
              ))}
              {panel("raw", () => (
                <RawRecordsBody
                  state={raw.state}
                  error={raw.error}
                  events={raw.state === "ready" ? raw() : undefined}
                  srcOf={srcOf}
                />
              ))}
            </div>
          </>
        )}
      </Show>
    </aside>
  );
}
