import type { ReportTrace, SessionContentHit } from "@rivus/estela-core";
import type { JSX } from "solid-js";
import { Match, onCleanup, onMount, Switch } from "solid-js";
import { ConnectionLost } from "@/components/connection-lost.tsx";
import { locale } from "@/i18n/locale.ts";
import { escapeBidi, unwrapDisplayPrompt } from "@/lib/event-text.ts";
import * as fmt from "@/lib/format.ts";
import { ErrorPanel } from "./error-panel.tsx";
import { LoadingPanel } from "./loading-panel.tsx";
import { createSessionLoad, reportSession, type SessionDriver } from "./model/load-session.ts";
import { ReportBanner } from "./report-banner.tsx";
import { SessionView } from "./session-view.tsx";

export type WorkspaceProps =
  | {
      readonly mode: "report";
      readonly report: ReportTrace;
      readonly topBar?: (crumbs: () => string[], onJump: () => void) => JSX.Element;
    }
  | {
      readonly mode: "standalone";
      readonly traceId: string;
      readonly hit?: SessionContentHit;
      readonly connect: () => Promise<SessionDriver>;
      readonly lost?: () => boolean;
      readonly topBar?: (crumbs: () => string[], onJump: () => void, ready: () => boolean) => JSX.Element;
    }
  | {
      readonly mode: "embedded";
      readonly connect: () => Promise<SessionDriver>;
      readonly actions?: (traceId: () => string) => JSX.Element;
    };

const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable);

export function Workspace(props: WorkspaceProps) {
  const embedded = props.mode === "embedded";
  const report = props.mode === "report" ? props.report : undefined;
  const root = fmt.elRef<HTMLDivElement>();
  const focusLedger = () => root.el?.querySelector<HTMLElement>('[data-testid="ledger"]')?.focus();

  onMount(() => {
    const ws = root.el;
    if (!ws) {
      return;
    }
    const owner = ws.ownerDocument;
    const findTarget = embedded ? ws : owner;
    const ok = (e: KeyboardEvent) => {
      const target = e.composedPath()[0] ?? e.target;
      return (
        ws.isConnected &&
        !ws.closest("[hidden]") &&
        !e.defaultPrevented &&
        !e.isComposing &&
        !isEditable(target) &&
        !(target instanceof Element && target.closest("[role=dialog], dialog[open]"))
      );
    };
    const find = (e: Event) => {
      if (!(e instanceof KeyboardEvent) || e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || !ok(e)) {
        return;
      }
      const trigger = ws.querySelector<HTMLButtonElement>('[data-testid="find-in-session"]');
      if (trigger) {
        e.preventDefault();
        e.stopPropagation();
        trigger.click();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "k" || !ok(e)) {
        return;
      }
      const scope = ws.getRootNode();
      const active = scope instanceof ShadowRoot ? scope.activeElement : owner.activeElement;
      const ledger = !embedded || ws.contains(active) ? ws.querySelector<HTMLElement>('[data-testid="ledger"]') : null;
      if (ledger) {
        e.preventDefault();
        ledger.focus();
      }
    };
    findTarget.addEventListener("keydown", find);
    owner.addEventListener("keydown", onKeyDown);
    onCleanup(() => {
      findTarget.removeEventListener("keydown", find);
      owner.removeEventListener("keydown", onKeyDown);
    });
  });

  const baked = report ? ({ status: "ready", session: reportSession(report) } as const) : undefined;
  const load =
    props.mode === "report"
      ? { state: () => baked!, retry: () => {}, follow: undefined }
      : createSessionLoad(props.mode === "standalone" ? props.traceId : "", props.connect, {
          failOnEventError: embedded
        });
  const ready = () => {
    const s = load.state();
    return s.status === "ready" ? s.session : undefined;
  };
  const loading = () => {
    const s = load.state();
    return s.status === "loading" ? s : undefined;
  };
  const failure = () => {
    const s = load.state();
    return s.status === "error" ? s.failure : undefined;
  };
  const crumbs = () => {
    const s = ready()?.trace.session;
    return [s?.cwd?.split("/").filter(Boolean).pop(), s?.title && unwrapDisplayPrompt(s.title)]
      .filter((x): x is string => Boolean(x))
      .map(escapeBidi);
  };
  const cls = fmt.cx(
    "flex h-full min-h-0 flex-col bg-background text-foreground",
    embedded && "border-b border-border"
  );
  return (
    <div ref={root.set} lang={locale()} class={cls}>
      {props.mode === "report"
        ? props.topBar?.(crumbs, focusLedger)
        : props.mode === "standalone"
          ? props.topBar?.(crumbs, focusLedger, () => ready() !== undefined)
          : undefined}
      <Switch>
        <Match when={loading()}>{(p) => <LoadingPanel bytesRead={p().bytesRead} totalBytes={p().totalBytes} />}</Match>
        <Match when={failure()}>{(f) => <ErrorPanel failure={f()} onRetry={load.retry} embedded={embedded} />}</Match>
        <Match when={ready()}>
          {(session) => (
            <>
              {props.mode === "standalone" && props.lost?.() && <ConnectionLost compact />}
              {report && <ReportBanner report={report} />}
              <SessionView
                session={session}
                hit={props.mode === "standalone" ? props.hit : undefined}
                report={report !== undefined}
                follow={load.follow}
                embedded={embedded}
                actions={props.mode === "embedded" ? props.actions?.(() => session().traceId) : undefined}
                onJump={focusLedger}
              />
            </>
          )}
        </Match>
      </Switch>
    </div>
  );
}
