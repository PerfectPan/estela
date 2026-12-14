import { randomBytes } from 'node:crypto'
import { chmod, lstat, mkdir, stat } from 'node:fs/promises'
import { isIP, isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { errnoCode, errorMessage } from '@rivus/estela-server'
import { sanitizeInline } from './failure.ts'

export function unbracketHost(host: string): string {
  const t = host.trim().toLowerCase()
  return t.startsWith('[') && t.endsWith(']') ? t.slice(1, -1) : t
}

/** @internal */
export function canonicalizeHost(host: string): string {
  const bare = unbracketHost(host)
  if (!bare) {
    return ''
  }
  try {
    if (isIP(bare) === 6) {
      return unbracketHost(new URL(`http://[${bare}]/`).hostname)
    }
    return /[@/?#\\:\s]/.test(bare) ? bare : unbracketHost(new URL(`http://${bare}/`).hostname)
  } catch {
    return bare
  }
}

/** @internal */
export const isWildcardHost = (host: string): boolean => {
  const c = canonicalizeHost(host)
  return c === '0.0.0.0' || c === '::'
}

export const isLoopbackHost = (host: string): boolean => {
  const c = canonicalizeHost(host)
  return c === 'localhost' || c === '::1' || (isIPv4(c) && c.startsWith('127.'))
}

export function dialableOrigin(host: string, port: number, fallbackOrigin: string): string {
  const c = canonicalizeHost(host)
  if (isWildcardHost(c)) {
    return `http://${c === '::' ? '[::1]' : '127.0.0.1'}:${port}`
  }
  return isLoopbackHost(c) ? `http://${isIP(c) === 6 ? `[${c}]` : c}:${port}` : fallbackOrigin
}

function defaultInterfaceAddresses(): string[] {
  try {
    return Object.values(networkInterfaces())
      .flatMap(e => e ?? [])
      .map(e => e.address.split('%')[0] ?? '')
      .filter(Boolean)
  } catch {
    return []
  }
}

/** Locks browser `Origin` headers on WS/SSE upgrades to this server's bound port and host. */
export function createServerOriginGate(host: string, localAddresses?: () => Iterable<string>) {
  const canonBind = canonicalizeHost(host)
  const wildcard = Boolean(canonBind) && isWildcardHost(canonBind)
  const readInterfaces = localAddresses ?? defaultInterfaceAddresses
  let activePort: number | undefined

  const isLocalInterfaceIp = (ip: string): boolean => {
    try {
      for (const addr of readInterfaces()) {
        const s = addr.split('%')[0]
        if (s && canonicalizeHost(s) === ip) {
          return true
        }
      }
    } catch {
      return false
    }
    return false
  }

  const isAllowed = (origin: string | undefined): boolean => {
    if (origin === undefined) {
      return true
    }
    if (!origin || origin === 'null' || activePort === undefined) {
      return false
    }
    let parsed: URL
    try {
      parsed = new URL(origin)
    } catch {
      return false
    }
    if (
      parsed.protocol !== 'http:'
      || parsed.username
      || parsed.password
      || (parsed.port === '' ? 80 : Number(parsed.port)) !== activePort
    ) {
      return false
    }
    const originHost = canonicalizeHost(parsed.hostname)
    if (!canonBind || canonBind === 'localhost') {
      return isLoopbackHost(originHost)
    }
    if (wildcard) {
      return isLoopbackHost(originHost) || (isIP(originHost) !== 0 && isLocalInterfaceIp(originHost))
    }
    return originHost === canonBind
  }

  return {
    setPort(port: number) {
      activePort = port
    },
    registry: {
      token: randomBytes(16).toString('hex'),
      registerFromUrl: (_url: string): string | undefined => undefined,
      isAllowed,
    },
  }
}

const SKIP = 'skipping DevFrame storage permission hardening'
const lstatOpt = (p: string) =>
  lstat(p).catch(e => {
    if (errnoCode(e) === 'ENOENT') {
      return undefined
    }
    throw e
  })

/** Best-effort POSIX hardening of `~/.estela/devframe` (0700) and `auth.json` (0600) without following symlinks. */
export async function secureDevframeDir(home: string, warn?: (message: string) => void): Promise<void> {
  if (process.platform === 'win32') {
    return
  }
  const estelaRoot = join(home, '.estela')
  try {
    const rootStats = await lstatOpt(estelaRoot)
    if (rootStats?.isSymbolicLink()) {
      if (!(await stat(estelaRoot).catch(() => undefined))?.isDirectory()) {
        warn?.(`~/.estela is a symbolic link that does not point to a directory; ${SKIP}`)
        return
      }
    } else if (rootStats && !rootStats.isDirectory()) {
      warn?.(`~/.estela is not a directory; ${SKIP}`)
      return
    }
    const dir = join(estelaRoot, 'devframe')
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const dirStats = await lstat(dir)
    if (dirStats.isSymbolicLink() || !dirStats.isDirectory()) {
      warn?.(`~/.estela/devframe is ${dirStats.isSymbolicLink() ? 'a symbolic link' : 'not a directory'}; ${SKIP}`)
      return
    }
    await chmod(dir, 0o700)
    const authFile = join(dir, 'auth.json')
    const authStats = await lstatOpt(authFile)
    if (authStats && !authStats.isSymbolicLink() && authStats.isFile()) {
      await chmod(authFile, 0o600)
    }
  } catch (error) {
    warn?.(`Could not set permissions on ~/.estela/devframe: ${sanitizeInline(errorMessage(error))}`)
  }
}
