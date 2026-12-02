/**
 * Display names of the registered agents. They are product names and stay in English in every
 * locale (glossary in dictionary.zh-CN.ts). An unknown agent shows its id.
 */
const AGENT_NAMES: Record<string, string> = {
  agy: 'Antigravity CLI',
  auggie: 'Auggie CLI',
  'claude-code': 'Claude Code',
  cline: 'Cline CLI',
  codex: 'Codex',
  copilot: 'GitHub Copilot CLI',
  dim: 'DimCode',
  dsh: 'DeepSeek Harness',
  goose: 'Goose',
  grok: 'Grok Build',
  'gemini-cli': 'Gemini CLI',
  kilo: 'Kilo CLI',
  kimi: 'Kimi Code',
  opencode: 'OpenCode',
  pi: 'Pi',
  qoder: 'Qoder CLI',
  'qwen-code': 'Qwen Code',
  zcode: 'ZCode',
}

export function agentName(id: string): string {
  return AGENT_NAMES[id] ?? id
}
