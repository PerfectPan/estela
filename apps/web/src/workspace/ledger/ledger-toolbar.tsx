import { For } from "solid-js";
import { Btn } from "@/components/btn.tsx";
import { Icon } from "@/components/icon.tsx";
import { num } from "@/i18n/locale-format.ts";
import { translate as t, type MessageKey } from "@/i18n/locale.ts";
import { cx } from "@/lib/format.ts";
import type { LedgerFilter, LedgerLayout } from "../model/ledger-model.ts";
import type { FollowControl } from "../model/load-session.ts";
import type { WorkspaceState } from "../model/workspace-state.ts";

const CHIPS: readonly LedgerFilter[] = ["all", "requests", "tools", "failures"];
const LAYOUTS: readonly (readonly [LedgerLayout, MessageKey])[] = [
  ["turns", "ledger.layoutTurns"],
  ["lanes", "ledger.layoutLanes"]
];

const S = {
  bar: "@container flex min-h-[42px] shrink-0 flex-wrap items-center justify-between border-b border-border py-1",
  find: "flex h-[28px] items-center gap-1.5 rounded-[7px] border border-input px-2 text-muted-foreground hover:bg-accent hover:text-foreground",
  chip: "flex items-center gap-1.5 rounded-[7px] border py-1 whitespace-nowrap",
  on: "border-input bg-muted text-foreground",
  off: "border-transparent text-muted-foreground hover:text-foreground"
} as const;

export function LedgerToolbar(props: {
  state: WorkspaceState;
  finding: boolean;
  follow?: FollowControl;
  embedded?: boolean;
  onFind: () => void;
}) {
  const s = props.state;
  const emb = props.embedded;
  const follow = () => (props.follow?.supported() ? props.follow : undefined);
  const barCls = cx(S.bar, emb ? "gap-x-2 gap-y-1 px-4" : "gap-x-3 gap-y-1 pr-4 pl-5");
  const chipCls = (on: boolean, sz = "text-[12.5px]") => cx(S.chip, sz, emb ? "px-2" : "px-2.5", on ? S.on : S.off);
  const dimCls = () => cx(S.chip, "px-2 text-[12.5px]", emb ? "gap-1.5" : "gap-2", s.dim() ? S.on : S.off);
  const followBtn = () => {
    const f = follow();
    if (!f) {
      return null;
    }
    const [err, live] = [f.error(), f.following()];
    const tip = err
      ? t("ledger.followError", { reason: err })
      : t(live ? "ledger.followPauseHint" : "ledger.followResumeHint");
    const cls = cx(
      S.chip,
      "px-2 text-[12.5px]",
      err ? "border-destructive/60 bg-muted text-foreground" : live ? S.on : S.off
    );
    const dot = cx("size-1.5 shrink-0 rounded-full", err ? "bg-destructive" : live ? "bg-kind-user" : "bg-subtle");
    return (
      <Btn
        aria-pressed={live}
        title={tip}
        class={cls}
        data-testid="follow-toggle"
        data-state={err ? "error" : live ? "live" : "paused"}
        onClick={() => f.toggle()}
      >
        <span aria-hidden="true" class={dot} />
        {t(live ? "ledger.followLive" : "ledger.followPaused")}
      </Btn>
    );
  };

  return (
    <div class={barCls}>
      <div
        class={cx("flex items-center", emb ? "gap-1" : "gap-2")}
        role="radiogroup"
        aria-label={t("ledger.filterLabel")}
      >
        <For each={CHIPS}>
          {(id) => (
            <Btn
              role="radio"
              aria-checked={s.filter() === id}
              class={chipCls(s.filter() === id, emb ? "text-[12.5px]" : "text-[13px]")}
              onClick={() => s.setFilter(id)}
            >
              {t(`ledger.${id}`)}
              {id === "failures" && s.failures() > 0 && (
                <span class="font-mono text-[11px] text-destructive">{num(s.failures())}</span>
              )}
            </Btn>
          )}
        </For>
      </div>
      <div class={cx("flex items-center", emb ? "gap-1.5" : "gap-2")}>
        <Btn
          class={S.find}
          aria-label={t("find.label")}
          aria-keyshortcuts="/"
          aria-expanded={props.finding}
          title={t("find.label")}
          data-testid="find-in-session"
          onClick={props.onFind}
        >
          <Icon name="search" />
          <kbd class="font-mono text-[11px]" aria-hidden="true">
            /
          </kbd>
        </Btn>
        <div class="flex items-center gap-1" role="radiogroup" aria-label={t("ledger.layoutLabel")}>
          <For each={LAYOUTS}>
            {([id, lbl]) => (
              <Btn
                role="radio"
                aria-checked={s.layout() === id}
                class={chipCls(s.layout() === id)}
                data-testid={`layout-${id}`}
                onClick={() => s.setLayout(id)}
              >
                {t(lbl)}
              </Btn>
            )}
          </For>
        </div>
        <Btn
          aria-pressed={s.dim()}
          title={t("ledger.dimHidden")}
          class={dimCls()}
          data-testid="dim-hidden"
          onClick={() => s.setDim(!s.dim())}
        >
          <Icon name="eye" />
          <span class={emb ? undefined : "@min-[830px]:hidden"}>{t("ledger.dimHiddenCompact")}</span>
          {!emb && <span class="hidden @min-[830px]:inline">{t("ledger.dimHidden")}</span>}
        </Btn>
        {followBtn()}
      </div>
      {follow()?.error() && (
        <p role="alert" class="m-0 basis-full text-[12px] text-destructive" data-testid="follow-error">
          {t("ledger.followError", { reason: follow()!.error()! })}
        </p>
      )}
    </div>
  );
}
