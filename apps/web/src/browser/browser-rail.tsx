import type { AgentListEntry } from "@rivus/estela-core";
import type { JSX } from "solid-js";
import { For } from "solid-js";
import { AgentMark } from "@/components/agent-mark.tsx";
import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { num } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";

export type BrowserFlags = { compaction: boolean; subagents: boolean; failed: boolean };

const FLAG_ITEMS = [
  ["compaction", "has-compaction", "browser.hasCompaction"],
  ["subagents", "has-subagents", "browser.hasSubagents"],
  ["failed", "has-failed-tools", "browser.hasFailedTools"]
] as const;

const S = {
  rail: "flex w-[232px] shrink-0 flex-col gap-[22px] overflow-y-auto border-r border-border bg-background px-2.5 py-[18px]",
  row: "flex min-h-8 w-full shrink-0 items-center justify-between gap-2 rounded-[7px] px-2 text-left text-[13px]",
  on: "bg-muted text-foreground",
  off: "text-muted-foreground hover:bg-accent hover:text-foreground",
  chkLbl: "flex h-7 cursor-pointer items-center gap-[9px] px-2 text-[13px] text-muted-foreground hover:text-foreground",
  chkBox:
    "flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
  summary:
    "flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-[7px] px-2 text-[12px] text-subtle hover:bg-accent hover:text-foreground [&::-webkit-details-marker]:hidden"
} as const;

const group = (label: string, body: JSX.Element) => (
  <div class="flex flex-col gap-0.5">
    <span class="rail-label px-2.5 pb-1.5 text-subtle">{label}</span>
    {body}
  </div>
);

const filterRow = (
  active: () => boolean,
  label: () => string,
  count: () => number,
  onClick: () => void,
  mark?: string,
  detail?: () => string | undefined
) => (
  <Btn aria-pressed={active()} data-agent={mark} class={`${S.row} ${active() ? S.on : S.off}`} onClick={onClick}>
    <span class="flex min-w-0 items-center gap-[9px] py-1">
      {mark && <AgentMark id={mark} />}
      <span class="min-w-0">
        <span class="block truncate" title={label()}>
          {label()}
        </span>
        {detail?.() && (
          <span class="block truncate font-mono text-[11px] text-subtle" title={detail()}>
            {detail()}
          </span>
        )}
      </span>
    </span>
    <span class="shrink-0 font-mono text-[11.5px] text-subtle">{num(count())}</span>
  </Btn>
);

export function BrowserRail(props: {
  agents: readonly AgentListEntry[];
  agent: string | undefined;
  onAgent: (next: string | undefined) => void;
  projects: readonly (readonly [string, number])[];
  project: string | undefined;
  onProject: (next: string | undefined) => void;
  flags: BrowserFlags;
  onToggleFlag: (key: keyof BrowserFlags, checked: boolean) => void;
  open?: boolean;
}) {
  const totalAgents = () => props.agents.reduce((s, a) => s + a.count, 0);
  const populatedAgents = () => props.agents.filter((a) => a.count > 0 || props.agent === a.id);
  const emptyAgents = () => props.agents.filter((a) => a.count === 0 && props.agent !== a.id);
  const renderAgent = (a: AgentListEntry) =>
    filterRow(
      () => props.agent === a.id,
      () => a.displayName,
      () => a.count,
      () => props.onAgent(props.agent === a.id ? undefined : a.id),
      a.id,
      () => (a.count === 0 && a.checked ? t("browser.checked", { path: a.checked }) : undefined)
    );
  return (
    <aside
      id="browser-rail"
      class={`${S.rail} ${props.open ? "absolute inset-y-0 left-0 z-20 flex shadow-lg md:static md:z-auto md:shadow-none" : "hidden md:flex"}`}
      aria-label={t("browser.agents")}
    >
      {group(
        t("browser.agents"),
        <>
          {filterRow(
            () => !props.agent,
            () => t("browser.allAgents"),
            totalAgents,
            () => props.onAgent(undefined)
          )}
          <For each={populatedAgents()}>{renderAgent}</For>
          {emptyAgents().length > 0 && (
            <details class="mt-0.5" open={totalAgents() === 0}>
              <summary class={S.summary}>
                <Icon name="chevronRight" size={12} class="shrink-0 transition-transform [[open]_&]:rotate-90" />
                <span class="truncate">{t("browser.noSessionsGroup", { count: num(emptyAgents().length) })}</span>
              </summary>
              <div class="mt-0.5 flex flex-col gap-0.5">
                <For each={emptyAgents()}>{renderAgent}</For>
              </div>
            </details>
          )}
        </>
      )}
      {props.projects.length > 0 &&
        group(
          t("browser.projects"),
          <For each={props.projects}>
            {([name, cnt]) =>
              filterRow(
                () => props.project === name,
                () => name,
                () => cnt,
                () => props.onProject(props.project === name ? undefined : name)
              )
            }
          </For>
        )}
      {group(
        t("browser.showOnly"),
        <For each={FLAG_ITEMS}>
          {([key, name, label]) => (
            <label class={S.chkLbl}>
              <input
                type="checkbox"
                name={name}
                id={name}
                class="peer sr-only"
                checked={props.flags[key]}
                onChange={(e) => props.onToggleFlag(key, e.currentTarget.checked)}
              />
              <span
                class={`${S.chkBox} ${props.flags[key] ? "border-kind-request bg-kind-request" : "border-input"}`}
                aria-hidden="true"
              >
                {props.flags[key] && <Icon name="check" size={10} class="text-background" strokeWidth="3" />}
              </span>
              {t(label)}
            </label>
          )}
        </For>
      )}
    </aside>
  );
}
