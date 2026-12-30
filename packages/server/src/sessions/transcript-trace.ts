import type { Transcript } from "@rivus/agent-kit/transcript";
import { compact, type Trace } from "@rivus/estela-kernel";

export const transcriptToTrace = (transcript: Transcript): Trace => {
  const startedAt = transcript.session.startedAt === 1 ? undefined : transcript.session.startedAt;
  const endedAt = transcript.session.endedAt === 1 ? undefined : transcript.session.endedAt;
  const session =
    startedAt === transcript.session.startedAt && endedAt === transcript.session.endedAt
      ? transcript.session
      : compact({ ...transcript.session, startedAt, endedAt });
  // @rivus/agent-kit uses ts === 1 (1 ms post-epoch) as its missing-timestamp sentinel, including in mixed logs.
  const events = transcript.events.some((e) => e.ts === 1)
    ? transcript.events.map((e) => (e.ts === 1 ? { ...e, ts: 0 } : e))
    : transcript.events;
  return compact({
    schema: "estela" as const,
    agent: transcript.agent,
    agentVersion: transcript.agentVersion,
    session,
    capabilities: [...transcript.capabilities],
    agents: transcript.agents,
    events,
    skipped: transcript.skipped.map(({ source: { file, line }, reason }) => ({ file, line, reason }))
  });
};
