import type { SessionAdapter } from "@rivus/agent-kit/sessions";
import type { Transcript, TranscriptEvent } from "@rivus/agent-kit/transcript";
import type { EventOf, Trace, TraceEvent } from "@rivus/estela-kernel";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
export const fixturePath = (agent: string, rel: string) => join(REPO, "fixtures/sessions", agent, "conformance", rel);
export const SRC = { file: "f.jsonl", offset: 0, length: 1, line: 1 };

export function tempBag(prefix = "estela-") {
  const dirs: string[] = [];
  const closables: { close(): void }[] = [];
  return {
    async dir(p = prefix) {
      const d = await mkdtemp(join(tmpdir(), p));
      dirs.push(d);
      return d;
    },
    own<T extends { close(): void }>(x: T): T {
      closables.push(x);
      return x;
    },
    async clean() {
      for (const c of closables.splice(0)) {
        try {
          c.close();
        } catch {
          /* closed */
        }
      }
      await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
    }
  };
}

export const ev = <K extends TraceEvent["kind"]>(
  kind: K,
  id: string,
  seq: number,
  payload: EventOf<K>["payload"],
  extra?: Partial<EventOf<K>>
) => ({ id, seq, ts: seq + 1, kind, payload, source: { ...SRC, line: seq + 1 }, ...extra }) as EventOf<K>;
export const userEv = (id: string, seq: number, text: string, extra?: Partial<EventOf<"user">>) =>
  ev("user", id, seq, { text }, extra);
export const asstEv = (id: string, seq: number, text: string, extra?: Partial<EventOf<"assistant">>) =>
  ev("assistant", id, seq, { text }, extra);
export const reqEv = (
  id: string,
  seq: number,
  payload: EventOf<"request">["payload"] = {},
  extra?: Partial<EventOf<"request">>
) => ev("request", id, seq, payload, { requestId: id, ...extra });

export const traceOf = (events: TraceEvent[], extra?: Partial<Trace>): Trace => ({
  schema: "estela",
  agent: "test",
  session: { id: "s" },
  capabilities: ["requests", "usage"],
  agents: [{ id: "main" }],
  events,
  skipped: [],
  ...extra
});
export const txOf = (agent: string, id: string, events: TranscriptEvent[]): Transcript => ({
  agent,
  session: { id },
  capabilities: ["requests", "usage"],
  agents: [{ id: "main" }],
  skipped: [],
  events
});
export const claudeUser = (cwd: string, content: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    sessionId: "s1",
    version: "2.0.0",
    cwd,
    type: "user",
    uuid: "u1",
    parentUuid: null,
    timestamp: "2026-02-01T00:00:00.000Z",
    message: { role: "user", content },
    ...extra
  });
export const makeAdapter = (
  agent: string,
  roots: string[],
  discover: SessionAdapter["discover"],
  load: SessionAdapter["load"]
): SessionAdapter => ({
  specificationVersion: "sessions-v1",
  agent,
  displayName: agent,
  home: { defaultPath: [] },
  capabilities: ["requests"],
  roots: () => roots,
  discover,
  detect: async () => false,
  load
});
