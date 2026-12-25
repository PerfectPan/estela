import type { SessionListRow } from "@rivus/estela-core";
import { For } from "solid-js";
import { dash } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";

const [SHAPE_W, SHAPE_H, SHAPE_BASE, SHAPE_MAX, SHAPE_BAR] = [296, 46, 30, 24, 2];

export function PreviewShape(props: { state: SessionListRow["state"]; shape: readonly number[] }) {
  const maxShape = () => Math.max(1, ...props.shape);
  const slot = () => SHAPE_W / Math.max(1, props.shape.length);
  return (
    <div class="flex flex-col gap-2">
      <span class="section-label text-muted-foreground">{t("browser.shape")}</span>
      {props.shape.length > 0 ? (
        <svg
          width={SHAPE_W}
          height={SHAPE_H}
          viewBox={`0 0 ${SHAPE_W} ${SHAPE_H}`}
          class="block max-w-full"
          role="img"
          aria-label={t("browser.shape")}
        >
          <For each={props.shape}>
            {(v, i) => {
              const h = () => Math.max(1, (v / maxShape()) * SHAPE_MAX);
              const x = () => i() * slot() + Math.max(0, (slot() - SHAPE_BAR) / 2);
              return (
                <rect
                  x={x()}
                  y={SHAPE_BASE - h()}
                  width={Math.min(SHAPE_BAR, slot())}
                  height={h()}
                  rx="0.8"
                  fill="var(--kind-request)"
                />
              );
            }}
          </For>
          <line x1="0" y1={SHAPE_BASE} x2={SHAPE_W} y2={SHAPE_BASE} stroke="var(--input)" />
        </svg>
      ) : (
        <p class="m-0 flex h-[46px] items-center text-[12px] text-subtle">
          {props.state === "pending"
            ? t("browser.shapePending")
            : props.state === "failed"
              ? dash()
              : t("browser.shapeMissing")}
        </p>
      )}
    </div>
  );
}
