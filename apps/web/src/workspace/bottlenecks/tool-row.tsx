import type { ToolBreakdown } from "@rivus/estela-kernel";
import { Show } from "solid-js";
import { Icon } from "@/components/icon.tsx";
import { byteCount, bytes, dash, failureRate, fmtSpan, num, numOpt } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { escapeBidi } from "@/lib/event-text.ts";
import * as fmt from "@/lib/format.ts";
import type { WorkspaceState } from "../model/workspace-state.ts";
import { JumpButton, type Summary } from "./jump-button.tsx";

const S = {
  tr: "group font-mono text-[11.5px] hover:bg-accent [&>td]:border-t [&>td]:border-border [&>td]:px-2",
  th: "sticky left-0 z-[1] min-w-[120px] border-t border-border bg-secondary pr-2 text-left font-medium group-hover:bg-accent",
  nameBtn: "block h-[33px] w-full max-w-[200px] truncate text-left"
} as const;

export function ToolRow(props: {
  state: WorkspaceState;
  summary: () => Summary;
  rawName: string | undefined;
  rel: (tool: ToolBreakdown) => number;
}) {
  const tool = () => props.summary().tools.get(props.rawName);
  const name = () => (props.rawName === undefined ? t("bottlenecks.unnamed") : escapeBidi(props.rawName));
  const p = () => {
    const cur = tool();
    return cur?.status === "paired" ? cur : undefined;
  };
  const fText = () => {
    const cur = p();
    return cur ? `${num(cur.failures.count)} (${failureRate(cur.failures.rate)})` : dash();
  };
  const fail = () => {
    const cur = p();
    return cur?.failures.status === "some" ? cur.failures.first : undefined;
  };
  const tm = () => p()?.timing;
  const out = () => p()?.output;
  const cov = () => {
    const [cur, curOut] = [tool(), out()];
    return (
      cur &&
      curOut &&
      t("bottlenecks.outputCoverage", {
        value: byteCount(curOut.bytes),
        count: num(curOut.count),
        total: num(cur.paired)
      })
    );
  };
  const bTxt = (n: number) => `${bytes(n)}${out()?.shortened ? "*" : ""}`;
  return (
    <Show when={tool()}>
      {(cur) => (
        <tr class={S.tr}>
          <th scope="row" class={S.th}>
            <JumpButton
              state={props.state}
              event={() => cur().first}
              title={() => t("bottlenecks.first", { name: name() })}
              body={() => <bdi dir="auto">{name()}</bdi>}
              cls={S.nameBtn}
            />
            <span class="absolute bottom-0 left-0 h-0.5 bg-kind-tool" style={{ width: `${props.rel(cur()) * 100}%` }} />
          </th>
          <td>{num(cur().calls)}</td>
          <td>{num(cur().paired)}</td>
          <td>
            <Show when={fail()} fallback={fText()}>
              {(f) => (
                <JumpButton
                  state={props.state}
                  event={f}
                  title={() => t("bottlenecks.failure", { name: name() })}
                  label={() => `${t("bottlenecks.failure", { name: name() })} · ${fText()}`}
                  body={() => (
                    <>
                      <Icon name="warning" size={13} />
                      {fText()}
                    </>
                  )}
                  cls="inline-flex items-center gap-1 text-destructive"
                />
              )}
            </Show>
          </td>
          <td>{numOpt(tm()?.count)}</td>
          <td>{fmt.formatOptional(tm()?.totalMs, fmtSpan, dash())}</td>
          <td>{fmt.formatOptional(tm()?.averageMs, fmtSpan, dash())}</td>
          <td>
            <Show when={tm()} fallback={dash()}>
              {(tCur) => (
                <JumpButton
                  state={props.state}
                  event={() => tCur().slowest}
                  title={() => t("bottlenecks.slow", { name: name() })}
                  label={() => `${t("bottlenecks.slow", { name: name() })} · ${fmtSpan(tCur().maxMs)}`}
                  body={() => fmtSpan(tCur().maxMs)}
                />
              )}
            </Show>
          </td>
          <td title={cov()}>
            <Show when={out()} fallback={dash()}>
              {(oCur) => (
                <>
                  {bTxt(oCur().bytes)}
                  {oCur().count < cur().paired && (
                    <span class="ml-1 text-muted-foreground">
                      ({num(oCur().count)}/{num(cur().paired)})
                    </span>
                  )}
                </>
              )}
            </Show>
          </td>
          <td>
            <Show when={out()} fallback={dash()}>
              {(oCur) => (
                <JumpButton
                  state={props.state}
                  event={() => oCur().largest}
                  title={() => t("bottlenecks.large", { name: name(), size: byteCount(oCur().largestBytes) })}
                  label={() =>
                    t("bottlenecks.large", {
                      name: name(),
                      size: `${byteCount(oCur().largestBytes)}${out()?.shortened ? "*" : ""}`
                    })
                  }
                  body={() => bTxt(oCur().largestBytes)}
                />
              )}
            </Show>
          </td>
        </tr>
      )}
    </Show>
  );
}
