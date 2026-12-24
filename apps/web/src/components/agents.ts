// prettier-ignore
export const AGENTS: Record<string, readonly [string, string]> = {
  agy: ['Antigravity CLI', 'A'], auggie: ['Auggie CLI', 'AU'], 'claude-code': ['Claude Code', 'C'],
  cline: ['Cline CLI', 'CL'], codex: ['Codex', 'X'], copilot: ['GitHub Copilot CLI', 'CP'],
  dim: ['DimCode', 'DM'], dsh: ['DeepSeek Harness', 'D'], goose: ['Goose', 'GO'],
  grok: ['Grok Build', 'G'], 'gemini-cli': ['Gemini CLI', 'GM'], kilo: ['Kilo CLI', 'KL'],
  kimi: ['Kimi Code', 'K'], opencode: ['OpenCode', 'O'], pi: ['Pi', 'P'],
  qoder: ['Qoder CLI', 'Q'], 'qwen-code': ['Qwen Code', 'QW'], zcode: ['ZCode', 'Z'],
};

export const agentName = (id: string): string => AGENTS[id]?.[0] ?? id;
