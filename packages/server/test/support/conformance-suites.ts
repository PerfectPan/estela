import type { ConformanceSession } from '@rivus/agent-kit/testing'
import { oversizedSession } from '@rivus/agent-kit/testing'

/**
 * The fixture sessions of `conformance.test.ts`, one table per adapter: what each session's files demonstrate,
 * where its discovery starts, and the oversized file its discover lists. Split from the test for the line limit.
 */

const CLAUDE: ConformanceSession[] = [
  { path: 'plain/session.jsonl', records: 7, capabilities: ['requests', 'usage', 'durations', 'reasoning', 'hooks'] },
  { path: 'compaction/session.jsonl', records: 7, capabilities: ['compaction', 'compactionTokens'] },
  {
    path: 'subagent/session.jsonl',
    files: ['subagent/session.jsonl', 'subagent/session/subagents/agent-helper.jsonl'],
    records: 5,
    capabilities: ['subagents'],
  },
  { path: 'unknown-type/session.jsonl', records: 5, capabilities: [] },
  {
    path: 'regroup/session.jsonl',
    files: ['regroup/session.jsonl', 'regroup/session/subagents/workflows/wf-demo/agent-nested.jsonl'],
    records: 14,
    capabilities: ['requests', 'usage', 'subagents'],
  },
  {
    path: 'prompt-snapshot/session.jsonl',
    files: ['prompt-snapshot/session.jsonl', 'prompt-snapshot/session/subagents/agent-worker.jsonl'],
    records: 13,
    capabilities: ['requests', 'usage', 'subagents', 'systemPrompt', 'toolSchemas'],
  },
  { path: 'host-context/session.jsonl', records: 8, capabilities: [] },
]

const CODEX: ConformanceSession[] = [
  {
    path: 'rollout-plain.jsonl',
    records: 14,
    capabilities: ['requests', 'usage', 'durations', 'reasoning', 'systemPrompt'],
  },
  { path: 'rollout-token-count.jsonl', records: 14, capabilities: ['requests', 'usage'] },
  { path: 'rollout-compaction.jsonl', records: 11, capabilities: ['compaction', 'subagents'] },
  { path: 'rollout-subagent.jsonl', records: 9, capabilities: ['subagents'] },
  { path: 'rollout-unknown.jsonl', records: 6, capabilities: [] },
  {
    path: 'rollout-features.jsonl',
    records: 14,
    capabilities: [
      'requests',
      'usage',
      'durations',
      'compaction',
      'compactionTokens',
      'hooks',
      'systemPrompt',
      'toolSchemas',
    ],
  },
]

const GEMINI: ConformanceSession[] = [
  { path: 'plain/chats/session-1.jsonl', records: 9, capabilities: ['requests', 'usage', 'reasoning'] },
  { path: 'compaction/chats/session-1.jsonl', records: 6, capabilities: ['compaction', 'compactionTokens'] },
  { path: 'message-update/chats/session-1.jsonl', records: 5, capabilities: ['requests', 'usage'] },
  { path: 'unknown-type/chats/session-1.jsonl', records: 2, capabilities: [] },
]

const PI: ConformanceSession[] = [
  { path: 'plain/session.jsonl', records: 8, capabilities: ['requests', 'usage', 'reasoning'] },
  {
    path: 'compaction/session.jsonl',
    records: 8,
    capabilities: ['requests', 'usage', 'compaction', 'compactionTokens'],
  },
  {
    path: 'prompt/session.jsonl',
    records: 9,
    capabilities: ['requests', 'usage', 'compaction', 'compactionTokens', 'systemPrompt', 'toolSchemas'],
  },
  { path: 'unknown-type/session.jsonl', records: 3, capabilities: [] },
]

const DSH: ConformanceSession[] = [
  {
    path: 'plain/session.v4.jsonl',
    records: 9,
    capabilities: ['requests', 'usage', 'reasoning', 'systemPrompt', 'toolSchemas'],
  },
  {
    // The same session compressed, as DeepSeek Harness writes it. A compressed log has no lines to
    // count on disk, so the decompressed records are named by the line each one occupies.
    path: 'plain/session.v4.jsonl.zstd',
    records: 9,
    recordKeys: Array.from({ length: 9 }, (_, index) => `plain/session.v4.jsonl.zstd\0${index + 1}`),
    capabilities: ['requests', 'usage', 'reasoning', 'systemPrompt', 'toolSchemas'],
  },
  {
    path: 'timed/session.v4.jsonl',
    records: 10,
    capabilities: ['requests', 'usage', 'durations', 'reasoning'],
  },
  {
    // Its local subagents run in sessions of their own (`spawn-child`, `fork-child`), attached as lanes.
    path: 'parent/session.v4.jsonl',
    files: ['parent/session.v4.jsonl', 'spawn-child/session.v4.jsonl', 'fork-child/session.v4.jsonl'],
    records: 19,
    capabilities: ['requests', 'usage', 'subagents'],
  },
  { path: 'hooks/session.v4.jsonl', records: 5, capabilities: ['requests', 'usage', 'hooks'] },
  {
    path: 'compaction/session.v4.jsonl',
    records: 10,
    capabilities: ['requests', 'usage', 'compaction', 'compactionTokens', 'systemPrompt'],
  },
  { path: 'unknown-type/session.v4.jsonl', records: 3, capabilities: [] },
]

const OPENCODE: ConformanceSession[] = [
  {
    path: 'opencode.db',
    sessionId: 'ses_smoke',
    records: 8,
    recordKeys: Array.from({ length: 8 }, (_, index) => `opencode.db\0${index + 1}`),
    capabilities: ['requests', 'usage', 'reasoning'],
  },
  // The kit's own conformance sessions, merged into the same database.
  {
    path: 'opencode.db',
    sessionId: 'ses_features',
    records: 4,
    recordKeys: Array.from({ length: 4 }, (_, index) => `opencode.db\0${index + 1}`),
    capabilities: ['compaction', 'compactionTokens', 'subagents'],
    compactionShadowing: false,
  },
  {
    path: 'opencode.db',
    sessionId: 'ses_plain',
    records: 8,
    // A part whose message is missing is a record too, so the keys outnumber the records by one.
    recordKeys: Array.from({ length: 9 }, (_, index) => `opencode.db\0${index + 1}`),
    capabilities: ['requests', 'usage', 'durations', 'reasoning'],
  },
  {
    path: 'opencode.db',
    sessionId: 'ses_unknown',
    records: 5,
    recordKeys: Array.from({ length: 5 }, (_, index) => `opencode.db\0${index + 1}`),
    capabilities: ['requests', 'usage', 'durations'],
  },
]

const GROK: ConformanceSession[] = [
  {
    path: 'plain/updates.jsonl',
    records: 9,
    capabilities: ['requests', 'usage', 'durations', 'reasoning', 'hooks', 'systemPrompt', 'toolSchemas'],
  },
  { path: 'compaction/updates.jsonl', records: 4, capabilities: ['compaction', 'compactionTokens'] },
  { path: 'subagent/updates.jsonl', records: 6, capabilities: ['subagents'] },
  { path: 'unknown-type/updates.jsonl', records: 1, capabilities: [] },
]

// The agents below come with the fixtures their kit reader's own conformance suite uses, copied as they are.

const COPILOT: ConformanceSession[] = [
  {
    path: 'session-state/sess-1/events.jsonl',
    records: 19,
    capabilities: [
      'requests',
      'usage',
      'durations',
      'reasoning',
      'compaction',
      'compactionTokens',
      'hooks',
      'subagents',
      'systemPrompt',
    ],
  },
]

const QODER: ConformanceSession[] = [
  {
    path: 'projects/-u-me-work/s-1.jsonl',
    records: 6,
    capabilities: ['requests', 'usage', 'reasoning', 'compaction', 'compactionTokens', 'subagents'],
  },
  {
    path: 'projects/-u-me-work/s-hooks.jsonl',
    records: 9,
    capabilities: ['requests', 'usage', 'hooks'],
  },
]

const KIMI: ConformanceSession[] = [
  {
    path: 'sessions/wd_demo_111111111111/session_demo-1/agents/main/wire.jsonl',
    records: 21,
    capabilities: ['requests', 'usage', 'durations', 'reasoning', 'systemPrompt', 'toolSchemas'],
  },
  {
    path: 'sessions/wd_demo_111111111111/session_demo-2/agents/main/wire.jsonl',
    records: 19,
    capabilities: ['requests', 'usage', 'durations', 'systemPrompt'],
  },
  {
    path: 'sessions/wd_demo_111111111111/session_demo-3/agents/main/wire.jsonl',
    files: [
      'sessions/wd_demo_111111111111/session_demo-3/agents/main/wire.jsonl',
      'sessions/wd_demo_111111111111/session_demo-3/agents/sub_1/wire.jsonl',
    ],
    records: 15,
    capabilities: [
      'requests',
      'usage',
      'durations',
      'reasoning',
      'compaction',
      'compactionTokens',
      'subagents',
      'hooks',
      'systemPrompt',
    ],
  },
]

const AGY: ConformanceSession[] = [
  {
    // Discovery lists the full transcript when the folder has both; `sub-1` is a lane of `conv-1`, not its own session.
    path: 'antigravity-cli/brain/conv-1/.system_generated/logs/transcript_full.jsonl',
    files: [
      'antigravity-cli/brain/conv-1/.system_generated/logs/transcript_full.jsonl',
      'antigravity-cli/brain/sub-1/.system_generated/logs/transcript_full.jsonl',
    ],
    records: 14,
    capabilities: ['requests', 'usage', 'reasoning', 'compaction', 'subagents'],
  },
]

const zcode = (
  sessionId: string,
  records: number,
  capabilities: ConformanceSession['capabilities'],
  extra: Partial<Pick<ConformanceSession, 'compactionShadowing'>> & { keys?: number } = {},
): ConformanceSession => ({
  path: 'cli/db/db.sqlite',
  sessionId,
  records,
  recordKeys: Array.from({ length: extra.keys ?? records }, (_, index) => `cli/db/db.sqlite\0${index + 1}`),
  capabilities,
  ...(extra.compactionShadowing === undefined ? {} : { compactionShadowing: extra.compactionShadowing }),
})

/** The kit's own conformance sessions, one database row per record: the session, then each message and its parts. */
const ZCODE: ConformanceSession[] = [
  zcode('ses_fork', 9, ['requests', 'usage', 'durations', 'reasoning']),
  zcode('ses_features', 5, ['compaction', 'compactionTokens', 'subagents', 'systemPrompt'], {
    compactionShadowing: false,
  }),
  zcode('ses_plain', 9, ['requests', 'usage', 'durations', 'reasoning']),
  zcode('ses_unknown', 5, ['requests', 'usage', 'durations']),
  zcode('ses_order', 4, ['requests'], { keys: 5 }),
  zcode('ses_snapshot', 7, ['systemPrompt']),
]

/** The kit's runner checks that each listed key is covered: messages, subagent messages, compaction, and usage rows. */
const DIM: ConformanceSession[] = [
  {
    path: 'dimcode.sqlite',
    sessionId: 's1',
    records: 8,
    recordKeys: Array.from({ length: 5 }, (_, index) => `dimcode.sqlite\0${index + 1}`),
    capabilities: ['requests', 'usage', 'durations', 'reasoning', 'compaction', 'compactionTokens', 'subagents'],
  },
]

const AUGGIE: ConformanceSession[] = [
  {
    path: 'sessions-v2/--work-project--/session-1.jsonl',
    sessionId: 'session-1',
    records: 16,
    capabilities: ['requests', 'usage', 'reasoning', 'compaction', 'compactionTokens', 'subagents'],
  },
]

/** One root session, `demo`, with its subagent snapshots in the same folder; the keys are the messages of each file. */
const CLINE: ConformanceSession[] = [
  {
    path: 'data/sessions/demo/demo.messages.json',
    sessionId: 'demo',
    records: 4,
    recordKeys: [
      ...Array.from({ length: 10 }, (_, message) => `data/sessions/demo/demo.messages.json\0${message + 1}`),
      ...Array.from({ length: 2 }, (_, message) => `data/sessions/demo/explore.messages.json\0${message + 1}`),
      ...Array.from({ length: 2 }, (_, message) => `data/sessions/demo/reviewer__first.messages.json\0${message + 1}`),
      ...Array.from({ length: 4 }, (_, message) => `data/sessions/demo/reviewer__second.messages.json\0${message + 1}`),
    ],
    capabilities: ['requests', 'usage', 'reasoning', 'compaction', 'subagents', 'systemPrompt'],
    compactionShadowing: false,
  },
]

/** The kit's sessions, one database row per record: `s1` with its `child` subagent, and a fork `fork`. */
const GOOSE: ConformanceSession[] = [
  {
    path: 'sessions/sessions.db',
    sessionId: 's1',
    records: 12,
    recordKeys: [1, 3, 5, 7, 9, 11, 13, 15, 2, 4, 6, 8].map(line => `sessions/sessions.db\0${line}`),
    capabilities: ['requests', 'usage', 'reasoning', 'compaction', 'subagents'],
    compactionShadowing: false,
  },
  {
    path: 'sessions/sessions.db',
    sessionId: 'fork',
    records: 2,
    recordKeys: [17, 19].map(line => `sessions/sessions.db\0${line}`),
    capabilities: [],
  },
]

/** The kit's session with its `child` subagent, one database row per record. */
const KILO: ConformanceSession[] = [
  {
    path: 'kilo.db',
    sessionId: 's1',
    records: 17,
    recordKeys: Array.from({ length: 17 }, (_, index) => `kilo.db\0${index + 1}`),
    capabilities: ['requests', 'usage', 'durations', 'reasoning', 'compaction', 'subagents'],
    compactionShadowing: false,
  },
]

const QWEN_CODE: ConformanceSession[] = [
  {
    path: 'projects/demo/chats/sess-1.jsonl',
    sessionId: 'sess-1',
    files: ['projects/demo/chats/sess-1.jsonl', 'projects/demo/subagents/sess-1/agent-explore-1.jsonl'],
    records: 14,
    capabilities: [
      'requests',
      'usage',
      'durations',
      'reasoning',
      'compaction',
      'compactionTokens',
      'hooks',
      'subagents',
    ],
    compactionShadowing: false,
  },
]

/**
 * Where discovery starts, below an agent's conformance folder, for the agents whose root is not the folder itself:
 * the folder their home rule names.
 */
export const DISCOVERY_ROOTS: Partial<Record<string, string>> = {
  auggie: 'sessions-v2',
  cline: 'data/sessions',
  copilot: 'session-state',
  goose: 'sessions',
  qoder: 'projects',
  'qwen-code': 'projects',
  kimi: 'sessions',
  agy: 'antigravity-cli/brain',
}

/**
 * The adapters with one database file, whose discover reads the known path below a root instead of listing it;
 * the kit's runner then expects the sessions of a root it can enter but not list.
 */
export const LISTS_NOT_ROOT: ReadonlySet<string> = new Set(['opencode', 'zcode', 'dim', 'goose', 'kilo'])

/** Cline's snapshot is one JSON document, not lines: a version-1 snapshot with one long message, as the kit's suite builds it. */
const CLINE_OVERSIZED = JSON.stringify({
  version: 1,
  sessionId: 'big',
  agent: 'lead',
  updated_at: '2026-11-30T01:00:00Z',
  messages: [{ role: 'user', content: 'a'.repeat(150_000) }],
})

const repeated = (line: string) => () => oversizedSession(line)

/**
 * The oversized session each adapter's discover lists under a temp root of its own, as the kit's own suite builds it:
 * the file below that root, and its content of more than 128 KB. A database has no file ends, so it has no entry.
 */
export const OVERSIZED: Record<string, { readonly file: string; readonly content: () => string } | undefined> = {
  'claude-code': {
    file: 'session.jsonl',
    content: repeated('{"type":"user","timestamp":"2026-01-01T00:00:00.000Z","message":{"role":"user","content":"x"}}'),
  },
  auggie: {
    file: '--project--/large.jsonl',
    content: repeated(
      '{"type":"session","version":3,"id":"session-1","timestamp":"2026-01-01T00:00:00Z","cwd":"/work/project"}',
    ),
  },
  codex: {
    file: 'rollout-over.jsonl',
    content: repeated(
      '{"timestamp":"2026-01-01T00:00:00.000Z","type":"session_meta","payload":{"session_id":"big","cwd":"/work/app"}}',
    ),
  },
  cline: { file: 'big/big.messages.json', content: () => CLINE_OVERSIZED },
  grok: {
    file: 'updates.jsonl',
    content: repeated(
      '{"timestamp":"2026-01-01T00:00:00.000Z","params":{"update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":"x"}}}}',
    ),
  },
  pi: {
    file: 'session.jsonl',
    content: repeated(
      '{"type":"message","id":"big","parentId":null,"timestamp":"2026-01-01T00:00:00.000Z","message":{"role":"user","content":"x"}}',
    ),
  },
  dsh: {
    file: 'session.v4.jsonl',
    content: repeated(
      '{"type":"user/message","seq":1,"time":1767225600000,"data":{"role":"user","content":[{"type":"text","text":"x"}],"source":{"kind":"user"}}}',
    ),
  },
  'gemini-cli': {
    file: 'session-over.jsonl',
    content: repeated('{"id":"u-oversized","type":"user","content":"x","timestamp":"2026-01-01T00:00:00.000Z"}'),
  },
  'qwen-code': {
    file: 'demo/chats/large.jsonl',
    content: repeated(
      '{"uuid": "r1", "parentUuid": null, "sessionId": "sess-1", "timestamp": "2026-11-29T10:00:01.000Z", "type": "user", "cwd": "/work/demo", "version": "0.29.1", "provenance": "real_user", "message": {"role": "user", "parts": [{"text": "Inspect the project"}]}}',
    ),
  },
}

/** Every built-in adapter with its fixture sessions. */
export const SUITES = [
  ['claude-code', CLAUDE],
  ['codex', CODEX],
  ['copilot', COPILOT],
  ['grok', GROK],
  ['pi', PI],
  ['gemini-cli', GEMINI],
  ['dsh', DSH],
  ['opencode', OPENCODE],
  ['qoder', QODER],
  ['kimi', KIMI],
  ['agy', AGY],
  ['zcode', ZCODE],
  ['dim', DIM],
  ['auggie', AUGGIE],
  ['cline', CLINE],
  ['goose', GOOSE],
  ['kilo', KILO],
  ['qwen-code', QWEN_CODE],
] as const
