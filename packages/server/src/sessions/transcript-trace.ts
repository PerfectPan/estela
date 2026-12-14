import type { Transcript } from '@rivus/agent-kit/transcript'
import type { Trace } from '@rivus/estela-kernel'

export const transcriptToTrace = (transcript: Transcript): Trace => ({
  schema: 'estela',
  agent: transcript.agent,
  ...(transcript.agentVersion !== undefined ? { agentVersion: transcript.agentVersion } : {}),
  session: transcript.session,
  capabilities: [...transcript.capabilities],
  agents: transcript.agents,
  events: transcript.events,
  skipped: transcript.skipped.map(({ source: { file, line }, reason }) => ({ file, line, reason })),
})
