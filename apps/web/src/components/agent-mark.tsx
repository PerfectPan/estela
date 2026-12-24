import { AGENTS } from "./agents.ts";

const MARK_CLS =
  "flex size-[22px] shrink-0 items-center justify-center rounded-md border border-input font-mono text-[11px] font-medium";

export function AgentMark(props: { id: string }) {
  const style = () => ({ color: `var(--agent-${props.id}, var(--muted-foreground))` });
  return (
    <span class={MARK_CLS} style={style()} aria-hidden="true">
      {AGENTS[props.id]?.[1] ?? props.id.slice(0, 1).toUpperCase()}
    </span>
  );
}
