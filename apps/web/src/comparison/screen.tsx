import { compareSessions, snapshotPricing } from "@rivus/estela-kernel";
import { createEffect, createMemo, createSignal, mapArray, on, onCleanup, Show } from "solid-js";
import { ConnectionLost } from "@/components/connection-lost.tsx";
import { comparisonText as c } from "@/i18n/comparison.ts";
import { connectionLost, connectSession } from "@/shell/client.ts";
import { comparisonHash } from "@/shell/router.ts";
import { TopBar } from "@/shell/top-bar.tsx";
import { createSessionLoad, type SessionDriver } from "@/workspace/model/load-session.ts";
import { ContextChart } from "./context-chart.tsx";
import { Metrics } from "./metrics-table.tsx";
import { ACTION_BUTTON, SessionPicker } from "./session-picker.tsx";
import { SessionSide, type ComparisonLoad } from "./session-side.tsx";
import { Tools } from "./tools-table.tsx";

/** @internal */
export function createComparisonLoads(ids: () => [string, string], connect: () => Promise<SessionDriver>) {
  // Why: ownership follows traceId so swap preserves both views and replacing a side cancels only its stream.
  const loads = createMemo(
    mapArray(ids, (traceId): ComparisonLoad => {
      const [started, setStarted] = createSignal(false);
      const load = createMemo(() => (started() ? createSessionLoad(traceId, connect) : undefined));
      const state = () => load()?.state();
      const session = () => {
        const cur = state();
        return cur?.status === "ready" ? cur.session : undefined;
      };
      return { traceId, state, session, start: () => setStarted(true), retry: () => setStarted(false) };
    })
  );
  // Why: a second load-trace on the same connection supersedes the first.
  createEffect(() => {
    const sides = loads();
    if (!sides.some((s) => s.state()?.status === "loading")) {
      sides.find((s) => !s.state())?.start();
    }
  });
  return { a: () => loads()[0]!, b: () => loads()[1]! };
}

const S = {
  root: "flex h-full min-h-0 flex-col bg-background text-foreground max-[680px]:[&>header]:gap-1 max-[680px]:[&>header]:px-3 max-[680px]:[&>header_nav]:hidden max-[680px]:[&>header_kbd]:hidden max-[680px]:[&>header_button[aria-keyshortcuts]]:px-2 max-[680px]:[&>header_button[aria-keyshortcuts]_span]:sr-only",
  grid: "mb-6 grid grid-cols-2 gap-[clamp(22px,3vw,48px)] max-[980px]:grid-cols-1"
} as const;

export function Comparison(props: { ids: [string, string] }) {
  const sides = createComparisonLoads(
    () => props.ids,
    () => connectSession("snapshot")
  );
  const [choosing, choose] = createSignal<"A" | "B">();
  const comparison = createMemo(() => {
    const [a, b] = [sides.a().session(), sides.b().session()];
    return a && b ? compareSessions(a.trace, b.trace, snapshotPricing()) : undefined;
  });
  const search = () => {
    if (!connectionLost()) {
      choose("B");
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (!choosing() && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      search();
    }
  };
  window.addEventListener("keydown", onKey);
  onCleanup(() => window.removeEventListener("keydown", onKey));
  createEffect(
    on(
      () => props.ids,
      () => choose(undefined)
    )
  );

  return (
    <div class={S.root}>
      <TopBar
        crumbs={[c("title")]}
        searchIcon
        jumpLabel="browser.searchSessions"
        onJump={search}
        actions={
          <a class={ACTION_BUTTON} href={comparisonHash(props.ids[1], props.ids[0])}>
            {c("swap")}
          </a>
        }
      />
      {connectionLost() && <ConnectionLost compact />}
      <main class="min-h-0 flex-1 overflow-y-auto">
        <div class="mx-auto max-w-[1540px] px-[clamp(16px,3vw,48px)] pt-[18px] pb-11">
          <h1 class="sr-only">{c("title")}</h1>
          <div class={`${S.grid} border-b border-border pb-[18px]`}>
            <SessionSide side="A" load={sides.a()} info={comparison()?.a} onChange={() => choose("A")} />
            <SessionSide side="B" load={sides.b()} info={comparison()?.b} onChange={() => choose("B")} />
          </div>
          <Show when={comparison()}>
            {(data) => (
              <>
                <div class={S.grid}>
                  <Metrics data={data()} section="totals" />
                  <div class="min-w-0">
                    <ContextChart a={data().a.context} b={data().b.context} />
                    <Metrics data={data()} section="peaks" />
                  </div>
                </div>
                <Tools data={data()} />
              </>
            )}
          </Show>
        </div>
      </main>
      <Show when={choosing()}>
        {(side) => <SessionPicker side={side()} ids={props.ids} onClose={() => choose(undefined)} />}
      </Show>
    </div>
  );
}
