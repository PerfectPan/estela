import type { JSX } from "solid-js";
import { ConnectionLost } from "@/components/connection-lost.tsx";
import { Icon } from "@/components/icon.tsx";
import { Reload } from "@/components/reload.tsx";
import { num } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { connectionLost } from "@/shell/client.ts";

const S = {
  sWrap:
    "flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-[9px] border border-input bg-muted px-3.5 focus-within:border-ring",
  sIn: "h-full min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-subtle",
  sort: "shrink-0 text-[12.5px] whitespace-nowrap text-subtle"
} as const;

export function BrowserHeader(props: {
  total: number;
  pending: number;
  searching: boolean;
  hasVisible: boolean;
  skipped: number;
  error: string | undefined;
  searchLabel: string;
  input: string;
  searchRef: (el: HTMLInputElement) => void;
  onInput: (value: string) => void;
  onBlur: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
  filterToggle?: JSX.Element;
}) {
  return (
    <div class="flex flex-col gap-3 border-b border-border px-3 pt-4 pb-3.5 sm:gap-4 sm:px-[18px] sm:pt-[26px] sm:pb-[18px]">
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 class="m-0 text-[22px] font-semibold tracking-[-0.02em] sm:text-[26px]">{t("browser.title")}</h1>
        <span class="text-[13px] text-muted-foreground sm:text-[14px]">
          {t("browser.onThisMachine", { count: num(props.total) })}
        </span>
        {props.pending > 0 && (
          <span class="text-[12px] text-subtle" data-testid="summarizing">
            {t("browser.summarizing", { count: num(props.pending) })}
          </span>
        )}
      </div>
      <div class="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:gap-2.5">
        {props.filterToggle}
        <label class={S.sWrap}>
          <Icon name="search" size={16} class="shrink-0 text-muted-foreground" />
          <input
            ref={props.searchRef}
            type="search"
            id="session-search"
            name="session-search"
            class={S.sIn}
            maxlength={1000}
            autocomplete="off"
            placeholder={props.searchLabel}
            aria-label={props.searchLabel}
            value={props.input}
            onInput={(e) => props.onInput(e.currentTarget.value)}
            onBlur={props.onBlur}
            onKeyDown={props.onKeyDown}
          />
        </label>
        <span class={S.sort}>{t("browser.sortLastActive")}</span>
      </div>
      {((props.searching && props.hasVisible) || props.skipped > 0) && (
        <div role="status" class="flex gap-3 text-[12px] text-muted-foreground">
          {props.searching && props.hasVisible && <span>{t("browser.searching")}</span>}
          {props.skipped > 0 && <span>{t("browser.searchSkipped", { count: num(props.skipped) })}</span>}
        </div>
      )}
      {!connectionLost() && props.error && (
        <div class="flex items-center gap-3" role="alert">
          <p class="m-0 text-[13px] text-muted-foreground">{t("browser.connectionError", { reason: props.error })}</p>
          <Reload />
        </div>
      )}
      {connectionLost() && <ConnectionLost />}
    </div>
  );
}
