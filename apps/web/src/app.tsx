import type { ReportTrace } from "@rivus/estela-core";
import { Match, Show, Switch } from "solid-js";
import { SessionBrowser } from "@/browser/session-browser.tsx";
import { Comparison } from "@/comparison/screen.tsx";
import { CompareButton } from "@/comparison/compare-button.tsx";
import { connectionLost, connectSession } from "@/shell/client.ts";
import { ExportReport } from "@/shell/export-report.tsx";
import { isCatalogId, useRouter } from "@/shell/router.ts";
import { TopBar } from "@/shell/top-bar.tsx";
import { Workspace } from "@/workspace/workspace.tsx";

export function App(props: { report?: ReportTrace }) {
  if (props.report) {
    return (
      <Workspace
        mode="report"
        report={props.report}
        topBar={(crumbs, onJump) => <TopBar crumbs={crumbs()} report onJump={onJump} />}
      />
    );
  }
  const { route, openSession } = useRouter();
  const ws = () => {
    const r = route();
    return r.name === "workspace" ? r : undefined;
  };
  const cmp = () => {
    const r = route();
    return r.name === "compare" ? r.ids : undefined;
  };
  const browser = () => {
    const r = route();
    return r.name === "browser" ? r : undefined;
  };
  return (
    <Switch>
      <Match when={ws()} keyed>
        {(cur) => (
          <Workspace
            mode="standalone"
            traceId={cur.traceId}
            hit={cur.hit}
            connect={() => connectSession("live")}
            lost={connectionLost}
            topBar={(crumbs, onJump, ready) => (
              <TopBar
                crumbs={crumbs()}
                onJump={onJump}
                actions={
                  <Show when={ready()}>
                    <Show when={isCatalogId(cur.traceId)}>
                      <CompareButton traceId={cur.traceId} />
                    </Show>
                    <ExportReport traceId={cur.traceId} />
                  </Show>
                }
              />
            )}
          />
        )}
      </Match>
      <Match when={cmp()}>{(ids) => <Comparison ids={ids()} />}</Match>
      <Match when={browser()}>
        {(cur) => (
          <SessionBrowser
            onOpen={openSession}
            problem={cur().problem}
            previewAction={(row, catalog) => (
              <CompareButton traceId={row.traceId} catalog={catalog} disabled={row.state === "failed"} />
            )}
          />
        )}
      </Match>
    </Switch>
  );
}
