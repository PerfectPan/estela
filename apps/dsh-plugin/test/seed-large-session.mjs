#!/usr/bin/env node
// Generates a valid multi-frame dsh v4 `.jsonl.zstd` session of at least `targetBytes`
// decompressed JSONL bytes so plugin smoke tests can verify the 12 MB view budget (DSH-8)
// and non-blocking event-loop loading (#187) end to end inside `dsh web`.
import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync, realpathSync, statSync, writeSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { zstdCompressSync } from 'node:zlib'
import { encodeWorkspaceDir, registerSessionInWorkspace, writeProjectionCache } from './seed-session.mjs'

const WORDS = [
  'alpha',
  'build',
  'cache',
  'delta',
  'error',
  'field',
  'graph',
  'index',
  'json',
  'kernel',
  'lane',
  'model',
  'node',
  'offset',
  'parse',
  'query',
  'range',
  'slot',
  'token',
  'usage',
  'value',
  'width',
  'yield',
  'zero',
]

const TOOLS_PER_TURN = 3
const REGULAR_OUTPUT_BYTES = 8_192
const DEFAULT_LONGEST_BYTES = 65_536
const TURNS_PER_FRAME = 32
const TAIL_MARKER = 'DSH8_LONGEST_OUTPUT_TAIL_MARKER'

function buildCorpus(size) {
  let seed = 19
  const parts = []
  let length = 0
  while (length < size) {
    seed = (seed * 1103515245 + 12345) % 2147483648
    const word = `${WORDS[seed % WORDS.length]}${seed % 89 === 0 ? '\n' : ' '}`
    parts.push(word)
    length += word.length
  }
  return parts.join('')
}

const CORPUS = buildCorpus(128 * 1024)

function sampleText(length, salt) {
  let out = ''
  let offset = (salt * 7919) % CORPUS.length
  while (out.length < length) {
    const piece = CORPUS.slice(offset, offset + length - out.length)
    out += piece
    offset = 0
  }
  return out
}

const SURFACE_TYPES = new Set([
  'system/message',
  'developer/message',
  'user/message',
  'assistant/message',
  'tool/result',
])

/**
 * Generates one multi-frame dsh v4 `.jsonl.zstd` session whose decompressed JSONL size is at
 * least `targetBytes`, registers it in `storages/workspace.json`, and writes its projection cache.
 *
 * @param {object} options
 * @param {string} options.home - temporary `DSH_HOME` directory
 * @param {string} options.cwd - workspace path
 * @param {number} options.targetBytes - minimum decompressed JSONL byte size
 * @param {string} [options.title] - session title
 * @param {number} [options.longestOutputBytes] - exact length of the designated longest tool output
 */
export function seedLargeSession(options) {
  const {
    home,
    cwd: rawCwd,
    targetBytes,
    title = 'Estela large budget smoke',
    longestOutputBytes = DEFAULT_LONGEST_BYTES,
  } = options
  if (!Number.isFinite(targetBytes) || targetBytes <= 0) {
    throw new Error(`targetBytes must be a positive number, got ${String(targetBytes)}`)
  }
  if (!Number.isFinite(longestOutputBytes) || longestOutputBytes <= REGULAR_OUTPUT_BYTES) {
    throw new Error(
      `longestOutputBytes must exceed the regular ${REGULAR_OUTPUT_BYTES}-byte output length, got ${String(longestOutputBytes)}`,
    )
  }
  mkdirSync(rawCwd, { recursive: true })
  const cwd = realpathSync(rawCwd)
  const now = Date.now() - 2 * 60 * 1000
  const id = `session-${randomUUID()}`

  const sessionDir = join(home, 'sessions', encodeWorkspaceDir(cwd), id)
  mkdirSync(sessionDir, { recursive: true })
  const logPath = join(sessionDir, 'session.v4.jsonl.zstd')

  const header = {
    type: 'session',
    version: 4,
    id,
    createdAt: now,
    cwd,
    isSeeded: false,
    delegationDepth: 0,
    agentPreset: 'standard',
  }

  let decompressedBytes = 0
  let seq = -1
  let eventCount = 0
  let turn = 0
  let longOutputs = 0
  let lastPromptAt = now
  const longest = {
    callId: 'call-t1-0',
    length: Math.max(Math.floor(longestOutputBytes), TAIL_MARKER.length + 16),
    tailMarker: TAIL_MARKER,
  }

  const fd = openSync(logPath, 'w')
  try {
    const writeFrame = records => {
      if (records.length === 0) {
        return
      }
      const raw = `${records.map(entry => JSON.stringify(entry)).join('\n')}\n`
      const buf = Buffer.from(raw, 'utf8')
      decompressedBytes += buf.byteLength
      const compressed = zstdCompressSync(buf)
      writeSync(fd, compressed)
    }

    const nextRecord = (type, data) => {
      seq += 1
      eventCount += 1
      const entry = { type, seq, time: now + seq, data }
      if (SURFACE_TYPES.has(type)) {
        entry.surfaceOp = 'append'
      }
      return entry
    }

    writeFrame([header])

    let batch = [
      nextRecord('permission/preset', { preset: 'workspace-write' }),
      nextRecord('sandbox/mode', { mode: 'workspace-write' }),
      nextRecord('approval/policy', { policy: 'ask' }),
      nextRecord('system/message', {
        turn: 1,
        step: 1,
        message: {
          id: 'sys-0',
          role: 'system',
          source: { kind: 'system-prompt' },
          content: [{ type: 'text', text: 'You are a helpful coding assistant.' }],
        },
      }),
      nextRecord('request/header', {
        header: {
          config: { provider: 'test', model: 'test-model' },
          tools: [{ name: 'read' }],
        },
        reason: 'initial',
      }),
    ]

    do {
      turn += 1
      const step = 1
      const promptTime = now + seq + 2
      lastPromptAt = promptTime
      batch.push(nextRecord('turn/start', { turn }))
      batch.push(
        nextRecord('user/message', {
          role: 'user',
          content: [{ type: 'text', text: `Inspect batch ${turn} of large dsh log` }],
          source: { kind: 'user' },
          id: `u-lg-${turn}`,
        }),
      )
      batch.push(nextRecord('step/start', { turn, step }))

      const toolCalls = []
      for (let slot = 0; slot < TOOLS_PER_TURN; slot += 1) {
        toolCalls.push({
          type: 'tool-call',
          id: `call-t${turn}-${slot}`,
          name: 'read',
          arguments: JSON.stringify({ path: `/u/me/work/file-${turn}-${slot}.log` }),
        })
      }

      batch.push(
        nextRecord('assistant/message', {
          turn,
          step,
          stream: [],
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: `Reading batch ${turn} outputs.` }, ...toolCalls],
            source: { kind: 'model', provider: 'test', model: 'test-model' },
            id: `m-lg-${turn}`,
          },
          usage: {
            inputTokens: 1_000 + turn * 20,
            outputTokens: 120,
            totalTokens: 1_120 + turn * 20,
          },
        }),
      )

      for (let slot = 0; slot < TOOLS_PER_TURN; slot += 1) {
        const callId = `call-t${turn}-${slot}`
        const isLongest = turn === 1 && slot === 0
        const outputLength = isLongest ? longest.length : REGULAR_OUTPUT_BYTES
        const outputText = isLongest
          ? `${sampleText(outputLength - TAIL_MARKER.length - 1, turn * 31 + slot)}\n${TAIL_MARKER}`
          : sampleText(outputLength, turn * 31 + slot)
        if (outputLength > 4_096) {
          longOutputs += 1
        }
        batch.push(
          nextRecord('tool/call', {
            turn,
            step,
            callId,
            name: 'read',
            arguments: JSON.stringify({ path: `/u/me/work/file-${turn}-${slot}.log` }),
          }),
        )
        batch.push(
          nextRecord('tool/result', {
            turn,
            step,
            message: {
              id: `tr-lg-${turn}-${slot}`,
              role: 'tool',
              source: { kind: 'tool', callId },
              toolCallId: callId,
              content: [{ type: 'text', text: outputText }],
              isError: false,
            },
          }),
        )
      }

      batch.push(nextRecord('step/end', { turn, step }))
      batch.push(nextRecord('turn/end', { turn, reason: { kind: 'completed' } }))

      if (turn % TURNS_PER_FRAME === 0) {
        writeFrame(batch)
        batch = []
      }
    } while (decompressedBytes < targetBytes)

    batch.push(nextRecord('session/title', { title, messageSeqs: [], source: { kind: 'user' } }))
    writeFrame(batch)
  } finally {
    closeSync(fd)
  }

  registerSessionInWorkspace(home, cwd, id, now)
  writeProjectionCache(home, header, cwd, { lastSeq: seq, titleText: title, lastPromptAt })

  return {
    id,
    logPath,
    sessionDir,
    compressedBytes: statSync(logPath).size,
    decompressedBytes,
    eventCount,
    turns: turn,
    longOutputs,
    longest,
    lastSeq: seq,
    lastTurn: turn,
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const { values } = parseArgs({
    options: {
      home: { type: 'string' },
      cwd: { type: 'string' },
      'target-bytes': { type: 'string' },
      title: { type: 'string' },
      'longest-output-bytes': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help || !values.home || !values.cwd || !values['target-bytes']) {
    process.stdout.write(
      'Usage: node test/seed-large-session.mjs --home <DSH_HOME> --cwd <workspace path> --target-bytes <bytes> [--title <t>] [--longest-output-bytes <n>]\n',
    )
    process.exit(values.help ? 0 : 1)
  }
  const seeded = seedLargeSession({
    home: values.home,
    cwd: values.cwd,
    targetBytes: Number(values['target-bytes']),
    title: values.title,
    longestOutputBytes: values['longest-output-bytes'] ? Number(values['longest-output-bytes']) : undefined,
  })
  process.stdout.write(`${JSON.stringify(seeded)}\n`)
}
