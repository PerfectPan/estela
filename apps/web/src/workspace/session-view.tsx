import type { SessionContentHit } from "@rivus/estela-core";
import { DEFAULT_MAX_STRING } from "@rivus/estela-kernel";
import type { JSX } from "solid-js";
import { num } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { Inspector } from "./inspector/inspector.tsx";
import { Ledger } from "./ledger/ledger.tsx";
import { hasLedgerRow } from "./model/ledger-model.ts";
import type { FollowControl, LoadedSession } from "./model/load-session.ts";
import { compareChoices, compareTarget, createWorkspaceState } from "./model/workspace-state.ts";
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
      <div class="flex min-h-0 flex-1 flex-col @[760px]:flex-row" data-testid="workspace-split">
        <Ledger state={state} start={start()} follow={p.follow} embedded={p.embedded} />
        <Inspector state={state} start={start()} embedded={p.embedded} />
      </div>
    </div>
  );
}
