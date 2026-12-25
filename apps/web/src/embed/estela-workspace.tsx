import type { ReportLocale } from "@rivus/estela-core";
import type { Accessor, Setter } from "solid-js";
import { createSignal, ErrorBoundary, onCleanup, Show } from "solid-js";
import { render } from "solid-js/web";
import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { num } from "@/i18n/locale-format.ts";
import { applyLocale, locale, translate as t, type Locale } from "@/i18n/locale.ts";
import { messageOf } from "@/lib/event-text.ts";
import { ErrorPanel } from "@/workspace/error-panel.tsx";
import type { SessionDriver } from "@/workspace/model/load-session.ts";
import { Workspace } from "@/workspace/workspace.tsx";
import embedCss from "../styles.css?inline";
import type { WorkspaceReportResult, WorkspaceSource } from "./source.ts";
import { acquireSharedStyles, splitStylesheet, type SplitStylesheet } from "./stylesheet.ts";

let cachedSplit: SplitStylesheet | undefined;
const styles = (): SplitStylesheet => (cachedSplit ??= splitStylesheet(embedCss));
const resolveLocale = (v: string | null): Locale => (v?.toLowerCase().startsWith("zh") ? "zh-CN" : "en");

const createSourceDriver = (source: WorkspaceSource): SessionDriver => ({
  status: "connected",
  onStatus: () => () => {},
  open: () => source.open(),
  event: (traceId, id) => source.event(traceId, id),
  follow: source.subscribe
    ? {
        kind: "notify",
        subscribe: (onUpdate) => source.subscribe!(onUpdate),
        refresh: (current) => (source.refresh ? source.refresh(current) : source.open()),
        open: () => source.open()
      }
    : { kind: "none" },
  bindRevision: false
});

type ExportStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "exporting" }
  | { readonly kind: "done"; readonly result: WorkspaceReportResult }
  | { readonly kind: "error"; readonly reason: string };

const BTN =
  "flex h-[26px] shrink-0 items-center gap-1.5 rounded-[var(--radius)] border border-input bg-background px-2.5 text-[12px] whitespace-nowrap text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-60";
const ERR_CLS = "flex h-full min-h-0 flex-col border-b border-border bg-background text-foreground";

function EmbeddedExportReport(props: {
  traceId: () => string;
  onExport: (traceId: string, locale: ReportLocale) => Promise<WorkspaceReportResult>;
}) {
  const [status, setStatus] = createSignal<ExportStatus>({ kind: "idle" });
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });
  async function trigger(): Promise<void> {
    if (status().kind === "exporting") {
      return;
    }
    setStatus({ kind: "exporting" });
    try {
      const result = await props.onExport(props.traceId(), locale());
      if (!disposed) {
        setStatus({ kind: "done", result });
      }
    } catch (error) {
      if (!disposed) {
        setStatus({ kind: "error", reason: messageOf(error) });
      }
    }
  }
  const renderNote = () => {
    const s = status();
    if (s.kind === "done") {
      const dl = t("report.downloaded", { filename: s.result.filename });
      const title = s.result.truncated
        ? `${dl} — ${t("report.writtenDetail", { included: num(s.result.events), total: num(s.result.total) })}`
        : dl;
      return (
        <span
          role="status"
          data-testid="export-report-status"
          title={title}
          class="max-w-60 truncate text-[12px] text-muted-foreground"
        >
          {dl}
        </span>
      );
    }
    if (s.kind === "error") {
      const msg = t("report.exportFailed", { reason: s.reason });
      return (
        <span
          role="alert"
          data-testid="export-report-error"
          title={msg}
          class="max-w-60 truncate text-[12px] text-destructive"
        >
          {msg}
        </span>
      );
    }
    return null;
  };
  return (
    <div class="flex min-w-0 shrink-0 items-center gap-2">
      {renderNote()}
      <Btn
        class={BTN}
        data-testid="export-report"
        disabled={status().kind === "exporting"}
        onClick={() => void trigger()}
      >
        <Icon name="export" size={13} />
        <span>{t(status().kind === "exporting" ? "report.exporting" : "report.export")}</span>
      </Btn>
    </div>
  );
}

export class EstelaWorkspaceElement extends HTMLElement {
  static readonly observedAttributes = ["data-theme", "lang"] as const;
  readonly #shadow: ShadowRoot;
  readonly #mount: HTMLDivElement;
  readonly #style: HTMLStyleElement;
  readonly #source: Accessor<WorkspaceSource | undefined>;
  readonly #setSource: Setter<WorkspaceSource | undefined>;
  #dispose?: () => void;
  #releaseShared?: () => void;

  constructor() {
    super();
    [this.#source, this.#setSource] = createSignal<WorkspaceSource | undefined>(undefined);
    this.#shadow = this.attachShadow({ mode: "open" });
    this.#style = document.createElement("style");
    this.#mount = document.createElement("div");
    this.#mount.id = "app";
    this.#shadow.append(this.#style, this.#mount);
  }

  get source(): WorkspaceSource | undefined {
    return this.#source();
  }
  set source(next: WorkspaceSource | undefined) {
    this.#setSource(() => next);
  }

  connectedCallback(): void {
    const split = styles();
    if (this.#style.textContent !== split.shadowCss) {
      this.#style.textContent = split.shadowCss;
    }
    this.#releaseShared?.();
    this.#releaseShared = acquireSharedStyles(this.ownerDocument, split.documentCss);
    applyLocale(resolveLocale(this.getAttribute("lang")), this);
    if (!this.#dispose) {
      this.#mount.replaceChildren();
      this.#dispose = render(
        () => (
          <Show when={this.#source()} keyed>
            {(cur) => (
              <ErrorBoundary
                fallback={(error, reset) => (
                  <div lang={locale()} class={ERR_CLS}>
                    <ErrorPanel failure={{ kind: "error", reason: messageOf(error) }} onRetry={reset} embedded />
                  </div>
                )}
              >
                <Workspace
                  mode="embedded"
                  connect={async () => createSourceDriver(cur)}
                  actions={
                    cur.exportReport
                      ? (id) => <EmbeddedExportReport traceId={id} onExport={cur.exportReport!} />
                      : undefined
                  }
                />
              </ErrorBoundary>
            )}
          </Show>
        ),
        this.#mount
      );
    }
  }

  disconnectedCallback(): void {
    this.#dispose?.();
    this.#dispose = undefined;
    this.#mount.replaceChildren();
    this.#releaseShared?.();
    this.#releaseShared = undefined;
  }

  attributeChangedCallback(name: string, _old: string | null, next: string | null): void {
    if (name === "lang" && this.isConnected) {
      applyLocale(resolveLocale(next), this);
    }
  }
}
