import type { TraceEvent } from "@rivus/estela-kernel";
import { createEffect, createMemo, createSignal, For, on, onCleanup } from "solid-js";
import { bytes } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { escapeBidi, pretty, rowLine } from "@/lib/event-text.ts";
import { cx } from "@/lib/format.ts";
import { Btn } from "@/components/btn.tsx";
import { HighlightedText } from "@/components/highlighted-text.tsx";
import type { Entry, LedgerModel } from "../model/ledger-model.ts";
import type { EventMatch } from "../model/workspace-state.ts";

const [CACHE_SIZE, TEXT_CAP, TEXT_CHUNK, LINE_SLACK] = [20, 256 * 1024, 256 * 1024, 16 * 1024];
const PRE = "m-0 font-mono text-[11.5px] leading-[1.6] break-words whitespace-pre-wrap [unicode-bidi:isolate]";
const SHOW_ALL = "mt-3 self-start rounded-md border border-input px-2.5 py-1 text-[12px] text-link hover:bg-accent";

export function createEventCache<T, K = string>(
  load: (item: K) => Promise<T>,
  size = CACHE_SIZE,
  keyOf: (item: K) => string = (item) => String(item)
): (item: K) => Promise<T> {
  const map = new Map<string, Promise<T>>();
  return (item) => {
    const key = keyOf(item);
    const found = map.get(key);
    if (found) {
      map.delete(key);
      map.set(key, found);
      return found;
    }
    const next = load(item);
    map.set(key, next);
    next.catch(() => {
      if (map.get(key) === next) {
        map.delete(key);
      }
    });
    while (map.size > size) {
      map.delete(map.keys().next().value!);
    }
    return next;
  };
}

export const rawFetchKey = (tab: string, ids: readonly string[]): string | undefined =>
  tab === "raw" && ids.length > 0 ? ids.join("\0") : undefined;

type Lookup = (id: string) => TraceEvent | undefined;
const without = (obj: Record<string, unknown>, ...keys: string[]) =>
  Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k) && k !== "$truncated"));

export function inputText(entry: Entry, primary: TraceEvent | undefined, lookup: Lookup): string {
  if (entry.type === "hooks") {
    return entry.eventIds.map((id) => pretty(lookup(id)?.payload)).join("\n\n");
  }
  if (!primary) {
    return "";
  }
  return primary.kind === "tool_call"
    ? pretty(primary.payload.args)
    : primary.kind === "user" || primary.kind === "assistant" || primary.kind === "reasoning"
      ? (primary.payload.text ?? pretty(without(primary.payload)))
      : pretty(without(primary.payload));
}

export function outputText(
  entry: Entry,
  primary: TraceEvent | undefined,
  result: TraceEvent | undefined,
  model: LedgerModel,
  lookup: Lookup
): string {
  if (result) {
    const flags = without(result.payload, "output", "callId");
    return `${Object.keys(flags).length ? `${pretty(flags)}\n\n` : ""}${pretty(result.payload.output)}`;
  }
  if (!primary) {
    return "";
  }
  const req = model.requests.get(primary.id)?.entry;
  if (req) {
    return req.eventIds
      .map((id) => {
        const e = lookup(id) ?? model.byId.get(id);
        return e ? `[${e.kind}] ${rowLine(e)}` : "";
      })
      .filter(Boolean)
      .join("\n");
  }
  if (primary.kind === "compaction") {
    return pretty(primary.payload.summaryEventId ? lookup(primary.payload.summaryEventId)?.payload.text : undefined);
  }
  return entry.type === "event" && primary.kind === "tool_result" ? pretty(primary.payload.output) : "";
}

/** @internal */
export function cutAt(text: string, at: number): number {
  if (at >= text.length) {
    return text.length;
  }
  const nl = text.indexOf("\n", at);
  if (nl >= 0 && nl - at <= LINE_SLACK) {
    return nl + 1;
  }
  const code = text.charCodeAt(at - 1);
  return code >= 0xd800 && code <= 0xdbff ? at - 1 : at;
}

/** @internal */
export function textChunks(text: string, cap = TEXT_CAP, chunk = TEXT_CHUNK): { head: string; rest: string[] } {
  if (text.length <= cap) {
    return { head: text, rest: [] };
  }
  const headEnd = cutAt(text, cap);
  const rest: string[] = [];
  for (let at = headEnd; at < text.length;) {
    const end = cutAt(text, at + chunk);
    rest.push(text.slice(at, end));
    at = end;
  }
  return { head: text.slice(0, headEnd), rest };
}

type TextExpansion =
  | { readonly state: "collapsed" }
  | { readonly state: "expanding"; readonly shown: number }
  | { readonly state: "expanded" };

export function TextView(props: { text: string; muted?: boolean; match?: EventMatch }) {
  const chunks = createMemo(() => textChunks(props.text));
  const fieldStart = createMemo(() => (!props.match ? 0 : props.muted ? -1 : chunks().head.indexOf(props.match.text)));
  const excerpt = () => (fieldStart() < 0 ? props.match : undefined);
  const [exp, setExp] = createSignal<TextExpansion>({ state: "collapsed" });
  let frame = 0;
  createEffect(
    on(
      () => props.text,
      () => (cancelAnimationFrame(frame), setExp({ state: "collapsed" }))
    )
  );
  onCleanup(() => cancelAnimationFrame(frame));

  function expand(): void {
    const total = chunks().rest.length;
    setExp({ state: "expanding", shown: 0 });
    const step = () => {
      const cur = exp();
      if (cur.state !== "expanding") {
        return;
      }
      if (cur.shown + 1 < total) {
        setExp({ state: "expanding", shown: cur.shown + 1 });
        frame = requestAnimationFrame(step);
      } else {
        setExp({ state: "expanded" });
      }
    };
    frame = requestAnimationFrame(step);
  }

  const rest = () => {
    const c = exp();
    return c.state === "collapsed" ? [] : c.state === "expanded" ? chunks().rest : chunks().rest.slice(0, c.shown);
  };
  return (
    <div class="flex flex-col" data-testid="inspector-body" dir="auto">
      {excerpt() && (
        <pre class={cx(PRE, "mb-3 text-muted-foreground")}>
          <HighlightedText text={excerpt()!.text} pattern={excerpt()!.pattern} />
        </pre>
      )}
      <pre class={cx(PRE, props.muted ? "text-subtle" : "text-foreground")}>
        <HighlightedText
          text={chunks().head}
          pattern={excerpt() ? undefined : props.match?.pattern}
          fieldStart={fieldStart()}
        />
      </pre>
      <For each={rest()}>
        {(b) => (
          <pre class={cx(PRE, "text-foreground [contain-intrinsic-size:auto_2000px] [content-visibility:auto]")}>
            {escapeBidi(b)}
          </pre>
        )}
      </For>
      {chunks().rest.length > 0 && exp().state === "collapsed" && (
        <Btn class={SHOW_ALL} data-testid="show-all-text" onClick={expand}>
          {t("inspector.showAllText", { size: `≈${bytes(props.text.length)}` })}
        </Btn>
      )}
    </div>
  );
}
