const LETTER: Record<string, string> = {
  agy: 'A',
  auggie: 'AU',
  'claude-code': 'C',
  cline: 'CL',
  codex: 'X',
  copilot: 'CP',
  dim: 'DM',
  dsh: 'D',
  goose: 'GO',
  grok: 'G',
  'gemini-cli': 'GM',
  kilo: 'KL',
  kimi: 'K',
  opencode: 'O',
  pi: 'P',
  qoder: 'Q',
  'qwen-code': 'QW',
  zcode: 'Z',
}

function agentLetter(id: string): string {
  return LETTER[id] ?? id.slice(0, 1).toUpperCase()
}

/** The 22 px agent chip. Colors are `--agent-<id>` in styles.css. */
export function AgentMark(props: { id: string }) {
  return (
    <span
      class="font-mono flex size-[22px] shrink-0 items-center justify-center rounded-md border border-input text-[11px] font-medium"
      style={{ color: `var(--agent-${props.id}, var(--muted-foreground))` }}
      aria-hidden="true"
    >
      {agentLetter(props.id)}
    </span>
  )
}
