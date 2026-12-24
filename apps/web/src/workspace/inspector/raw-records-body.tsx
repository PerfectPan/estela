import { For } from "solid-js";
import { translate as t } from "@/i18n/locale.ts";
import { messageOf, pretty } from "@/lib/event-text.ts";
import type { SessionEvent } from "../model/load-session.ts";
import { TextView } from "./text-view.tsx";

const rawView = (e: SessionEvent) =>
  e.originalStatus === "available"
    ? { text: pretty(e.original), muted: false }
    : e.originalStatus === "unavailable"
      ? { text: t("inspector.rawUnavailable", { reason: e.reason }), muted: false }
      : { text: t("report.notIncluded"), muted: true };

export function RawRecordsBody(props: {
  state: "unresolved" | "pending" | "ready" | "refreshing" | "errored";
  error: unknown;
  events: SessionEvent[] | undefined;
  srcOf: (e: SessionEvent) => string;
}) {
  return (
    <>
      {props.state === "errored" ? (
        <TextView text={t("inspector.rawUnavailable", { reason: messageOf(props.error) })} />
      ) : props.state === "ready" ? (
        <div class="flex flex-col gap-4">
          <For each={props.events}>
            {(e) => {
              const shown = rawView(e);
              return (
                <div class="flex flex-col gap-1.5">
                  <span class="font-mono text-[11px] break-all text-subtle">{`${t("inspector.source")} ${props.srcOf(e)}`}</span>
                  <TextView text={shown.text} muted={shown.muted} />
                </div>
              );
            }}
          </For>
        </div>
      ) : (
        <TextView text={t("inspector.rawLoading")} muted />
      )}
    </>
  );
}
