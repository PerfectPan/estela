import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertTrace } from '@rivus/estela-schema'
import { describe, expect, it } from 'vite-plus/test'

const cliDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = join(cliDir, '../..')
const demo = join(repoRoot, 'fixtures/demo.trace.json')

/** The id of the first main-lane request after the demo trace's compaction. */
async function requestAfterCompaction(): Promise<string> {
  const value: unknown = JSON.parse(await readFile(demo, 'utf8'))
  assertTrace(value, demo)
  const at = value.events.findIndex(event => event.kind === 'compaction')
  if (at === -1) {
    throw new Error('the demo trace has no compaction')
  }
  const request = value.events.slice(at).find(event => event.kind === 'request' && event.agentId === undefined)
  if (!request) {
    throw new Error('the demo trace has no request after its compaction')
  }
  return request.id
}
const webDir = join(repoRoot, 'apps/web')

function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.NO_COLOR
  return env
}

function run(command: string, args: string[], cwd: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: childEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', reject)
    child.on('close', code => resolve({ code: code ?? 1, stdout, stderr }))
    child.stdin.end()
  })
}

async function ensureWebDist(): Promise<void> {
  if (existsSync(join(webDir, 'dist/index.html'))) {
    return
  }
  const vp = join(webDir, 'node_modules/.bin/vp')
  const { code, stderr } = await run(vp, ['build'], webDir)
  if (code !== 0) {
    throw new Error(stderr)
  }
}

async function treeContains(dir: string, needle: string): Promise<boolean> {
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (await treeContains(path, needle)) {
        return true
      }
      continue
    }
    const text = await readFile(path)
    if (text.includes(needle)) {
      return true
    }
  }
  return false
}

function mcpMessage(message: unknown): string {
  return `${JSON.stringify(message)}\n`
}

function isolatedCatalogEnv(home: string, cache: string): NodeJS.ProcessEnv {
  const env = childEnv()
  for (const name of [
    'ESTELA_PATH',
    'ESTELA_REDACT',
    'ESTELA_MCP_TOKEN',
    'CLAUDE_CONFIG_DIR',
    'CODEX_HOME',
    'DSH_HOME',
    'GROK_HOME',
    'GEMINI_CLI_HOME',
    'PI_CODING_AGENT_DIR',
    'XDG_DATA_HOME',
  ]) {
    delete env[name]
  }
  return { ...env, HOME: home, USERPROFILE: home, XDG_CACHE_HOME: cache }
}

/** Sends initialize + one `tools/call` over stdio to `bin.mjs` and collects stdout/stderr once id 2 arrives. */
function runMcpCall(
  args: string[],
  env: NodeJS.ProcessEnv,
  toolName: string,
  toolArgs: Record<string, unknown>,
): Promise<{ stdout: string; stderr: string }> {
  const request = [
    mcpMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'estela-smoke', version: '0.0.0' },
      },
    }),
    mcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    mcpMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: toolName, arguments: toolArgs },
    }),
  ].join('')
  const child = spawn(process.execPath, ['bin.mjs', ...args], {
    cwd: cliDir,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  return new Promise((resolve, reject) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    // Declared before `finish`, which clears it; armed once the handlers are in place.
    let timer: NodeJS.Timeout | undefined
    const finish = () => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      child.kill()
      const done = () => resolve({ stdout, stderr })
      if (child.exitCode !== null || child.signalCode !== null) {
        done()
      } else {
        child.once('close', done)
      }
    }
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
      const completeLines = stdout.split('\n').slice(0, -1)
      if (completeLines.some(line => line.includes('"id":2'))) {
        finish()
      }
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', reject)
    child.once('close', finish)
    timer = setTimeout(finish, 20000)
    child.stdin.write(request)
    child.stdin.end()
  })
}

describe('cli smoke', () => {
  it('build reads the session once and writes portable output without escape sequences', async () => {
    await ensureWebDist()
    const outDir = await mkdtemp(join(tmpdir(), 'at-m4a-build-'))
    // Counts full reads of the demo file in the child process: the platform reads through
    // `createReadStream`, and only the whole-file read has no `end` bound (the canonical
    // head check reads 4 KB). A bound of `undefined` counts as none, so the hook survives
    // a platform that passes the key with `end: undefined` for the whole-file read.
    const counter = [
      `import fs from 'node:fs'`,
      `import { syncBuiltinESMExports } from 'node:module'`,
      `let reads = 0`,
      `const createReadStream = fs.createReadStream`,
      `fs.createReadStream = function (path, opts) { if (String(path).endsWith('demo.trace.json') && !(opts && opts.end != null)) reads += 1; return createReadStream.call(this, path, opts) }`,
      `syncBuiltinESMExports()`,
      `process.on('exit', () => process.stderr.write('full-reads=' + reads + '\\n'))`,
    ].join('\n')
    try {
      const preload = `data:text/javascript,${encodeURIComponent(counter)}`
      const result = await run(
        process.execPath,
        ['--import', preload, 'bin.mjs', 'build', demo, '--out-dir', outDir],
        cliDir,
      )
      expect(result.code).toBe(0)
      expect(result.stderr).toContain('full-reads=1\n')
      expect(result.stdout).not.toContain('\u001b')
      expect(result.stdout).toContain('Load:')
      expect(result.stdout).toContain('Write:')
      expect(await treeContains(outDir, homedir())).toBe(false)
      expect(await treeContains(outDir, repoRoot)).toBe(false)
    } finally {
      await rm(outDir, { recursive: true, force: true })
    }
  })

  it('S10: mcp reconstruct returns completeness and stdout stays protocol', async () => {
    const request = [
      mcpMessage({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'estela-smoke', version: '0.0.0' },
        },
      }),
      mcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      mcpMessage({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'estela_reconstruct', arguments: { eventId: await requestAfterCompaction() } },
      }),
    ].join('')
    const child = spawn(process.execPath, ['bin.mjs', 'mcp', demo], {
      cwd: cliDir,
      env: childEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const stdout = await new Promise<string>((resolve, reject) => {
      let buf = ''
      const timer = setTimeout(() => {
        child.kill()
        resolve(buf)
      }, 20000)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        buf += chunk
        if (buf.includes('"id":2') && buf.includes('completeness')) {
          clearTimeout(timer)
          child.kill()
          resolve(buf)
        }
      })
      child.on('error', reject)
      child.stdin.write(request)
      child.stdin.end()
    })
    expect(stdout).toContain('"id":2')
    expect(stdout).toContain('completeness')
    for (const line of stdout.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) {
        continue
      }
      expect(() => JSON.parse(trimmed)).not.toThrow()
    }
  })

  it('mcp --no-index serves the catalog without creating, reading, or writing the session index', async () => {
    const root = await mkdtemp(join(tmpdir(), 'estela-mcp-no-index-'))
    try {
      const home = join(root, 'home')
      const sessionFile = join(home, '.claude/projects/app/session.jsonl')
      await mkdir(join(sessionFile, '..'), { recursive: true })
      await writeFile(
        sessionFile,
        `${JSON.stringify({
          type: 'user',
          uuid: 'u-1',
          timestamp: '2026-02-01T00:00:00.000Z',
          sessionId: 's-no-index',
          version: '2.0.0',
          cwd: join(home, 'work/demo'),
          message: { role: 'user', content: 'Check the no-index flag' },
        })}\n`,
      )

      // 1. Fresh cache with `--no-index`: serves the session and creates nothing under XDG_CACHE_HOME.
      const freshCache = join(root, 'cache-no-index')
      await mkdir(freshCache, { recursive: true })
      const noIndex = await runMcpCall(
        ['mcp', '--no-index'],
        isolatedCatalogEnv(home, freshCache),
        'estela_list_sessions',
        { agent: 'claude-code' },
      )
      expect(noIndex.stdout).toContain('Check the no-index flag')
      expect(noIndex.stderr).not.toContain('session index unavailable')
      expect(await readdir(freshCache)).toEqual([])

      // 2. Corrupt sentinel at the index path with `--no-index`: never opened, overwritten, or warned on.
      const sentinelCache = join(root, 'cache-sentinel')
      const sentinelFile = join(sentinelCache, 'rivus-estela', 'index.sqlite')
      await mkdir(join(sentinelFile, '..'), { recursive: true })
      await writeFile(sentinelFile, 'not-a-sqlite-database')
      const untouched = await runMcpCall(
        ['mcp', '--no-index'],
        isolatedCatalogEnv(home, sentinelCache),
        'estela_list_sessions',
        { agent: 'claude-code' },
      )
      expect(untouched.stdout).toContain('Check the no-index flag')
      expect(untouched.stderr).not.toContain('session index unavailable')
      expect(await readFile(sentinelFile, 'utf8')).toBe('not-a-sqlite-database')

      // 3. Control without `--no-index`: the same command opens and writes the index.
      const defaultCache = join(root, 'cache-default')
      await mkdir(defaultCache, { recursive: true })
      const withIndex = await runMcpCall(['mcp'], isolatedCatalogEnv(home, defaultCache), 'estela_list_sessions', {
        agent: 'claude-code',
      })
      expect(withIndex.stdout).toContain('Check the no-index flag')
      expect(existsSync(join(defaultCache, 'rivus-estela', 'index.sqlite'))).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
