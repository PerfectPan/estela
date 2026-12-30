import type { SessionContentHit } from "@rivus/estela-core";
import { DEFAULT_MAX_STRING } from "@rivus/estela-kernel";
import { createSignal, type JSX } from "solid-js";
import { num } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { elRef } from "@/lib/format.ts";
import { Inspector } from "./inspector/inspector.tsx";
import { Ledger } from "./ledger/ledger.tsx";
import { hasLedgerRow } from "./model/ledger-model.ts";
import type { FollowControl, LoadedSession } from "./model/load-session.ts";
import { compareChoices, compareTarget, createWorkspaceState } from "./model/workspace-state.ts";
import { trackPointerDrag } from "./pane-resizer.ts";
import { SessionHeader } from "./session-header.tsx";
import { Timeline } from "./timeline/timeline.tsx";

const NOTICE_CLS = "m-0 shrink-0 border-b border-border bg-secondary px-5 py-1.5 text-[12px] text-muted-foreground";

export function SessionView(p: {
  session: () => LoadedSession;
  report: boolean;
  hit?: SessionContentHit;
  follow?: FollowControl;
  embedded?: boolean;
  actions?: JSX.Element;
  onJump?: () => void;
}) {
  const state = createWorkspaceState(() => p.session());
  const [hit, model] = [p.hit, state.model()];
  const ev = hit && model.trace.events[hit.position];
  const found =
    hit &&
    ev &&
    ev.kind === hit.kind &&
    ev.ts === hit.ts &&
    ev.source.offset === hit.offset &&
    ev.source.length === hit.length &&
    hasLedgerRow(model, ev);
  if (found) {
    state.revealEvent(ev);
  }
  const viewNotice = () => {
    const info = p.session().trace.view;
    return !info
      ? undefined
      : info.fitted && !info.withinBudget
        ? t("workspace.overBudget")
        : info.maxString < DEFAULT_MAX_STRING
          ? t(p.report ? "report.cappedNotice" : "workspace.cappedNotice", {
              count: num(info.maxString)
            })
          : undefined;
  };
  const start = () => state.timeline().start;
  const compareId = () => {
    const sel = state.selectedEventId();
    return sel && state.tab() === "compare"
      ? compareTarget(compareChoices(state.model(), sel), state.comparePick())
      : undefined;
  };
  const split = elRef<HTMLDivElement>();
  const [inspectorWidth, setInspectorWidth] = createSignal<number | undefined>(undefined);
  const [resizing, setResizing] = createSignal(false);
  const maxSplitW = (total: number) => (total > 0 ? Math.max(360, Math.min(960, Math.round(total * 0.7))) : 960);
  const clampW = (val: number, total: number) => Math.max(320, Math.min(maxSplitW(total), Math.round(val)));
  const onSplitDown = (e: PointerEvent) => {
    if (e.button !== 0 || !(e.currentTarget instanceof Element) || !split.el) {
      return;
    }
    const rect = split.el.getBoundingClientRect();
    setResizing(true);
    trackPointerDrag(
      e.currentTarget,
      e,
      (move) => {
        if (move instanceof PointerEvent) {
          setInspectorWidth(clampW(rect.right - move.clientX, rect.width));
        }
      },
      () => setResizing(false)
    );
  };
  const onSplitKey = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      setInspectorWidth(undefined);
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && split.el) {
      e.preventDefault();
      const base =
        inspectorWidth() ?? (split.el.querySelector<HTMLElement>("[data-testid=inspector]")?.clientWidth || 470);
      setInspectorWidth(clampW(base + (e.key === "ArrowLeft" ? 24 : -24), split.el.clientWidth));
    }
  };
  return (
    <div class="@container flex min-h-0 flex-1 flex-col">
      <SessionHeader
        trace={p.session().trace}
        summary={p.session().summary}
        cost={state.cost()}
        embedded={p.embedded}
        actions={p.actions}
        onJump={p.onJump}
      />
      {hit && !found && (
        <p role="status" class={NOTICE_CLS}>
          {t("workspace.matchUnavailable")}
        </p>
      )}
      {viewNotice() && (
        <p class={NOTICE_CLS} data-testid="view-notice">
          {viewNotice()}
        </p>
      )}
      <Timeline state={state} compareId={compareId()} />
      <div
        ref={split.set}
        class="flex min-h-0 flex-1 flex-col @[760px]:flex-row"
        style={inspectorWidth() !== undefined ? { "--inspector-w": `${inspectorWidth()}px` } : undefined}
        data-testid="workspace-split"
      >
        <Ledger state={state} start={start()} follow={p.follow} embedded={p.embedded} />
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("inspector.resize")}
          aria-valuemin={320}
          aria-valuemax={960}
          aria-valuenow={inspectorWidth() ?? 470}
          tabIndex={0}
          data-testid="inspector-resizer"
          class="group z-10 -mx-[3px] hidden w-1.5 shrink-0 cursor-ew-resize touch-none items-center justify-center outline-none select-none hover:bg-kind-request/20 focus-visible:bg-kind-request/25 @[760px]:flex"
          classList={{ "bg-kind-request/30": resizing() }}
          onPointerDown={onSplitDown}
          onDblClick={() => setInspectorWidth(undefined)}
          onKeyDown={onSplitKey}
        >
          <span
            class="h-8 w-[3px] rounded-full bg-input transition-colors group-hover:bg-kind-request"
            aria-hidden="true"
          />
        </div>
        <Inspector state={state} start={start()} embedded={p.embedded} />
      </div>
    </div>
  );
}
