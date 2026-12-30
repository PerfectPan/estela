import type { TraceEvent } from "@rivus/estela-kernel";
import { createEffect, createMemo, createSignal, For, on, onCleanup } from "solid-js";
import { bytes } from "@/i18n/locale-format.ts";
import { translate as t } from "@/i18n/locale.ts";
import { escapeBidi, pretty, rowLine } from "@/lib/event-text.ts";
import { cx } from "@/lib/format.ts";
import { isJsonBlock, type JsonToken, type JsonTokenKind, tokenizeJson } from "@/lib/json-highlight.ts";
import { Btn } from "@/components/btn.tsx";
import { HighlightedText } from "@/components/highlighted-text.tsx";
import { Icon } from "@/components/icon.tsx";
import type { Entry, LedgerModel } from "../model/ledger-model.ts";
import type { EventMatch } from "../model/workspace-state.ts";

const [CACHE_SIZE, TEXT_CAP, TEXT_CHUNK, LINE_SLACK] = [20, 256 * 1024, 256 * 1024, 16 * 1024];
const PRE = "m-0 font-mono text-[11.5px] leading-[1.6] break-words whitespace-pre-wrap [unicode-bidi:isolate]";
const SHOW_ALL = "mt-3 self-start rounded-md border border-input px-2.5 py-1 text-[12px] text-link hover:bg-accent";
const COPY_BTN =
  "absolute top-1.5 right-1.5 z-10 grid size-6 place-items-center rounded border border-border bg-secondary/90 text-muted-foreground opacity-75 backdrop-blur-sm transition-opacity hover:border-input hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring";
const JSON_CLS: Record<JsonTokenKind, string> = {
  key: "text-kind-request",
  string: "text-kind-user",
  number: "text-kind-tool",
  boolean: "text-kind-reasoning",
  null: "text-kind-reasoning",
  plain: "text-muted-foreground"
};

function renderJsonRange(tokens: readonly JsonToken[], lo: number, hi: number) {
  let pos = 0;
  return tokens.flatMap((tok) => {
    const start = pos;
    pos += tok.text.length;
    const [a, b] = [Math.max(start, lo), Math.min(pos, hi)];
    if (a >= b) {
      return [];
    }
    const piece = escapeBidi(tok.text.slice(a - start, b - start));
    return tok.kind === "plain" ? [piece] : [<span class={JSON_CLS[tok.kind]}>{piece}</span>];
  });
}

function renderJsonHighlighted(text: string, pattern?: RegExp, fieldStart = 0) {
  const tokens = tokenizeJson(text);
  const found = pattern?.exec(text.slice(fieldStart));
  if (!found) {
    return renderJsonRange(tokens, 0, text.length);
  }
  const [start, end] = [fieldStart + found.index, fieldStart + found.index + found[0].length];
  return (
    <>
      {renderJsonRange(tokens, 0, start)}
      <mark class="rounded-sm bg-foreground text-background">{escapeBidi(text.slice(start, end))}</mark>
      {renderJsonRange(tokens, end, text.length)}
    </>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (typeof document === "undefined") {
      return false;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    try {
      return document.execCommand("copy");
    } finally {
      ta.remove();
    }
  }
}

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
  const isJson = createMemo(() => !props.muted && chunks().rest.length === 0 && isJsonBlock(chunks().head));
  const fieldStart = createMemo(() => (!props.match ? 0 : props.muted ? -1 : chunks().head.indexOf(props.match.text)));
  const excerpt = () => (fieldStart() < 0 ? props.match : undefined);
  const [exp, setExp] = createSignal<TextExpansion>({ state: "collapsed" });
  const [copied, setCopied] = createSignal(false);
  let frame = 0;
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  let copySeq = 0;
  createEffect(
    on(
      () => props.text,
      () => (
        cancelAnimationFrame(frame),
        clearTimeout(copyTimer),
        (copySeq += 1),
        setExp({ state: "collapsed" }),
        setCopied(false)
      )
    )
  );
  onCleanup(() => {
    cancelAnimationFrame(frame);
    clearTimeout(copyTimer);
    copySeq += 1;
  });

  function onCopy(): void {
    const seq = ++copySeq;
    void copyText(props.text).then((ok) => {
      if (!ok || seq !== copySeq) {
        return;
      }
      setCopied(true);
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => setCopied(false), 1500);
    });
  }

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
  const showCopy = () => !props.muted && props.text.length > 0;
  const headPattern = () => (excerpt() ? undefined : props.match?.pattern);
  return (
    <div
      class={cx(
        "group/code relative flex flex-col",
        isJson() && "rounded-md border border-border bg-background px-3 py-2.5"
      )}
    >
      {showCopy() && (
        <Btn
          class={COPY_BTN}
          data-testid="copy-text"
          aria-label={t(copied() ? "inspector.copied" : "inspector.copy")}
          title={t(copied() ? "inspector.copied" : "inspector.copy")}
          onClick={onCopy}
        >
          <Icon name={copied() ? "check" : "copy"} size={13} class={copied() ? "text-kind-user" : undefined} />
        </Btn>
      )}
      <div class={cx("flex flex-col", showCopy() && "pr-7")} data-testid="inspector-body" dir="auto">
        {excerpt() && (
          <pre class={cx(PRE, "mb-3 text-muted-foreground")}>
            <HighlightedText text={excerpt()!.text} pattern={excerpt()!.pattern} />
          </pre>
        )}
        <pre class={cx(PRE, props.muted ? "text-subtle" : "text-foreground")}>
          {isJson() ? (
            renderJsonHighlighted(chunks().head, headPattern(), fieldStart())
          ) : (
            <HighlightedText text={chunks().head} pattern={headPattern()} fieldStart={fieldStart()} />
          )}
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
    </div>
  );
}
