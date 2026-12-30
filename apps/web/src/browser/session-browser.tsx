import type { SessionContentHit, SessionListRow } from "@rivus/estela-core";
import type { JSX } from "solid-js";
import { createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { browserText as b } from "@/i18n/browser.ts";
import { comparisonText as c } from "@/i18n/comparison.ts";
import { translate as t } from "@/i18n/locale.ts";
import { elRef } from "@/lib/format.ts";
import { createSessionStore, type PickerCatalog } from "@/shell/session-store.ts";
import { TopBar } from "@/shell/top-bar.tsx";
import { BrowserHeader } from "./browser-header.tsx";
import { BrowserRail, type BrowserFlags } from "./browser-rail.tsx";
import { MobileSessionBar } from "./mobile-session-bar.tsx";
import { SessionList } from "./session-list.tsx";
import { SessionPreview } from "./session-preview.tsx";

const [SEARCH_DEBOUNCE_MS, VISIBLE_FIRST, PENDING_POLL_MS, PROJECT_LIMIT] = [160, 40, 3_000, 8];
const S = {
  preview:
    "hidden w-[340px] shrink-0 flex-col gap-5 overflow-y-auto border-l border-border bg-secondary p-[22px] xl:flex",
  footer:
    "flex h-10 shrink-0 items-center gap-2.5 overflow-hidden border-t border-border px-3 text-[12px] text-subtle sm:px-[18px]",
  filterBtn:
    "flex h-10 shrink-0 items-center gap-1.5 rounded-[9px] border border-input bg-background px-2.5 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground md:hidden"
} as const;

function topProjects(
  rows: readonly SessionListRow[],
  agent: string | undefined,
  current: string | undefined
): [string, number][] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    if (r.project && (!agent || r.agent === agent)) {
      counts.set(r.project, (counts.get(r.project) ?? 0) + 1);
    }
  }
  const shown = [...counts.entries()]
    .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, PROJECT_LIMIT);
  if (current && !shown.some(([name]) => name === current)) {
    shown.push([current, counts.get(current) ?? 0]);
  }
  return shown;
}

function filterSessionRows(
  rows: readonly SessionListRow[],
  matches: ReadonlySet<string> | undefined,
  agent: string | undefined,
  project: string | undefined,
  f: BrowserFlags
): SessionListRow[] {
  return rows.filter(
    (r) =>
      (!matches || matches.has(r.traceId)) &&
      (!agent || r.agent === agent) &&
      (!project || r.project === project) &&
      (!f.compaction || (r.state === "ready" && (r.compactions ?? 0) > 0)) &&
      (!f.subagents || (r.state === "ready" && (r.subagents ?? 0) > 0)) &&
      (!f.failed || (r.state === "ready" && (r.failedTools ?? 0) > 0))
  );
}

const pendingOnScreen = (rows: readonly SessionListRow[]) =>
  rows
    .slice(0, VISIBLE_FIRST)
    .filter((r) => r.state === "pending")
    .map((r) => r.traceId);

const filterToggleBtn = (open: () => boolean, onToggle: () => void) => (
  <Btn class={S.filterBtn} aria-expanded={open()} aria-controls="browser-rail" onClick={onToggle}>
    <Icon name="bars" size={14} />
    <span>{b("filters")}</span>
  </Btn>
);

export function SessionBrowser(props: {
  onOpen: (traceId: string, hit: SessionContentHit | undefined) => void;
  problem?: "invalid" | "same";
  previewAction?: (row: SessionListRow, catalog: PickerCatalog) => JSX.Element;
}) {
  const store = createSessionStore();
  const [input, setInput, agent, setAgent, project, setProject] = [
    ...createSignal(""),
    ...createSignal<string>(),
    ...createSignal<string>()
  ];
  const [flags, setFlags] = createSignal<BrowserFlags>({ compaction: false, subagents: false, failed: false });
  const [preferredId, setPreferredId] = createSignal<string>();
  const [now, setNow, submitted, setSubmitted, railOpen, setRailOpen] = [
    ...createSignal(Date.now()),
    ...createSignal(false),
    ...createSignal(false)
  ];
  const [searchBox, listEl] = [elRef<HTMLInputElement>(), elRef<HTMLDivElement>()];
  const searchLabel = () => b(store.contentEnabled() ? "searchContent" : "search");

  const projects = createMemo(() => topProjects(store.rows(), agent(), project()));
  const visible = createMemo(() => filterSessionRows(store.rows(), store.matches(), agent(), project(), flags()));
  const selectedRow = createMemo(() => visible().find((r) => r.traceId === preferredId()) ?? visible()[0]);
  const selectedId = createMemo(() => selectedRow()?.traceId);
  createEffect(() => setPreferredId(selectedId()));

  function openRow(traceId: string | undefined): void {
    const row = traceId ? store.rows().find((item) => item.traceId === traceId) : undefined;
    if (row && row.state !== "failed") {
      props.onOpen(row.traceId, store.hits().get(row.traceId));
    }
  }
  const prioritize = () => {
    const first = pendingOnScreen(visible());
    if (first.length) {
      store.prioritize(first);
    }
  };

  createEffect(on(() => [agent(), project(), flags(), store.matches(), store.loaded()], prioritize, { defer: true }));

  function onListKey(e: KeyboardEvent): void {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const row = selectedRow();
      if (!row) {
        return;
      }
      const rows = visible();
      const next = rows[Math.min(rows.length - 1, Math.max(0, rows.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1)))]!;
      setPreferredId(next.traceId);
      listEl.el?.querySelector(`[data-trace-id="${CSS.escape(next.traceId)}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && selectedId()) {
      e.preventDefault();
      openRow(selectedId());
    }
  }

  createEffect(() => {
    if (submitted() && (selectedId() || !store.searching())) {
      setSubmitted(false);
      openRow(selectedId());
    }
  });

  function onSearchKey(e: KeyboardEvent): void {
    if (e.isComposing) {
      return;
    }
    if (e.key === "Escape") {
      searchBox.el?.blur();
    } else if (e.key !== "Enter") {
      onListKey(e);
    } else {
      e.preventDefault();
      if (selectedId() || !store.searching()) {
        openRow(selectedId());
      } else {
        store.search(input());
        setSubmitted(true);
      }
    }
  }

  onMount(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchBox.el?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    const clock = setInterval(() => setNow(Date.now()), 60_000);
    const poll = setInterval(() => {
      if (store.pending() > 0) {
        prioritize();
      }
    }, PENDING_POLL_MS);
    onCleanup(() => {
      window.removeEventListener("keydown", onKey);
      clearInterval(clock);
      clearInterval(poll);
    });
  });

  const empty = () =>
    store.searching()
      ? store.contentEnabled()
        ? b("searching")
        : t("common.loading")
      : b(store.rows().length === 0 ? "noSessions" : "noMatches");

  return (
    <div class="flex h-full min-h-0 flex-col bg-background text-foreground">
      <TopBar jumpText={b("searchSessions")} searchIcon onJump={() => searchBox.el?.focus()} />
      {props.problem && (
        <div role="alert" class="flex items-center gap-3 border-b border-border bg-secondary px-5 py-2">
          {c(props.problem)}
          <a href="#/" class="text-link hover:underline">
            {t("report.close")}
          </a>
        </div>
      )}
      <div class="relative flex min-h-0 flex-1 overflow-x-hidden">
        {railOpen() && (
          <div
            class="absolute inset-0 z-10 bg-background/60 md:hidden"
            aria-hidden="true"
            onClick={() => setRailOpen(false)}
          />
        )}
        <BrowserRail
          agents={store.agents()}
          agent={agent()}
          onAgent={setAgent}
          projects={projects()}
          project={project()}
          onProject={setProject}
          flags={flags()}
          onToggleFlag={(key, checked) => setFlags((prev) => ({ ...prev, [key]: checked }))}
          open={railOpen()}
        />
        <main class="flex min-w-0 flex-1 flex-col">
          <BrowserHeader
            total={store.rows().length}
            pending={store.pending()}
            searching={store.searching()}
            hasVisible={visible().length > 0}
            skipped={store.skipped()}
            error={store.error()}
            searchLabel={searchLabel()}
            input={input()}
            searchRef={searchBox.set}
            onInput={(value) => {
              setSubmitted(false);
              setInput(value);
              store.search(value, SEARCH_DEBOUNCE_MS);
            }}
            onBlur={() => setSubmitted(false)}
            onKeyDown={onSearchKey}
            filterToggle={filterToggleBtn(railOpen, () => setRailOpen((v) => !v))}
          />
          <SessionList
            ref={listEl.set}
            agents={store.agents()}
            rows={visible()}
            hits={store.hits()}
            now={now()}
            selected={selectedId()}
            empty={store.loaded() ? empty() : t("common.loading")}
            onSelect={setPreferredId}
            onOpen={openRow}
            onKeyDown={onListKey}
          />
          {selectedRow() && (
            <MobileSessionBar
              row={selectedRow()!}
              hasHit={store.hits().has(selectedRow()!.traceId)}
              onOpen={openRow}
              action={props.previewAction?.(selectedRow()!, store)}
            />
          )}
          <footer class={S.footer}>
            <Icon name="terminal" size={14} />
            <span class="font-mono">npx @rivus/estela</span>
            <span>· {t("common.nothingLeaves")}</span>
          </footer>
        </main>
        <aside class={S.preview}>
          {selectedRow() && (
            <>
              <SessionPreview
                row={selectedRow()!}
                hit={store.hits().get(selectedRow()!.traceId)}
                agents={store.agents()}
                pricesVersion={store.pricesVersion()}
                now={now()}
                onOpen={openRow}
              />
              {props.previewAction?.(selectedRow()!, store)}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
