import type { Transcript } from "@rivus/agent-kit/transcript";
import { compact, type Trace } from "@rivus/estela-kernel";

export const transcriptToTrace = (transcript: Transcript): Trace =>
  compact({
    schema: "estela" as const,
    agent: transcript.agent,
    agentVersion: transcript.agentVersion,
    session: transcript.session,
    capabilities: [...transcript.capabilities],
    agents: transcript.agents,
    events: transcript.events,
    skipped: transcript.skipped.map(({ source: { file, line }, reason }) => ({ file, line, reason }))
  });
