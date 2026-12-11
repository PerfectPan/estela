import { watch as fsWatch } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'

/** Minimal watcher interface satisfied by Node's `FSWatcher` and test doubles. */
export interface DirWatcher {
  close: () => void
  on: (event: 'error', listener: (error: Error) => void) => unknown
}

export type WatchFactory = (
  dir: string,
  listener: (eventType: string, filename: string | Buffer | null) => void,
) => DirWatcher

export function defaultWatch(
  dir: string,
  listener: (eventType: string, filename: string | Buffer | null) => void,
): DirWatcher {
  return fsWatch(dir, { persistent: false }, listener)
}

function closeQuietly(watcher: DirWatcher): void {
  try {
    watcher.close()
  } catch {
    // Ignore close errors during teardown or error recovery.
  }
}

function decodeFilename(filename: string | Buffer | null): string | undefined {
  if (filename === null) {
    return undefined
  }
  const name = typeof filename === 'string' ? filename : filename.toString('utf8')
  return name.length > 0 ? name : undefined
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

async function fileStampKey(path: string): Promise<string> {
  try {
    const info = await stat(path)
    return `${info.size}:${info.mtimeMs}`
  } catch {
    return 'missing'
  }
}

async function dirEntryStampKey(dir: string): Promise<string> {
  try {
    const names = (await readdir(dir)).toSorted()
    return names.join('\0')
  } catch {
    return 'missing'
  }
}

export interface WatchDirsOptions {
  readonly targetPath: string
  readonly watchFn: WatchFactory
  readonly pollIntervalMs: number
  readonly onChange: () => void
}

/**
 * Manages non-recursive directory `fs.watch` handles and stat-poll fallback for one session:
 * ignores SQLite `-shm` read-sidecar notifications and unrelated sibling files, watches candidate
 * subagent directories while a child lane is unavailable, and closes watches removed by a rewrite.
 */
export class SessionDirWatcher {
  private readonly targetPath: string
  private readonly primaryDir: string
  private readonly projectDir: string | undefined
  private readonly primaryBase: string
  private readonly primaryStem: string
  private readonly watchFn: WatchFactory
  private readonly pollIntervalMs: number
  private readonly onChange: () => void

  private readonly watchedFiles = new Set<string>()
  private readonly unavailableLanes = new Set<string>()
  private readonly subagentProbeDirs = new Set<string>()
  private readonly unavailableChildDirs = new Set<string>()
  private readonly watchers = new Map<string, DirWatcher>()
  private readonly polledStamps = new Map<string, string>()

  private pollTimer: ReturnType<typeof setInterval> | undefined
  private pollingInFlight = false
  private stopped = false

  constructor(options: WatchDirsOptions) {
    this.targetPath = options.targetPath
    this.primaryDir = dirname(options.targetPath)
    const parent = dirname(this.primaryDir)
    this.projectDir = parent !== this.primaryDir ? parent : undefined
    this.primaryBase = basename(options.targetPath)
    this.primaryStem = basename(options.targetPath, extname(options.targetPath))
    this.watchFn = options.watchFn
    this.pollIntervalMs = options.pollIntervalMs
    this.onChange = options.onChange
  }

  private isStopped(): boolean {
    return this.stopped
  }

  private hasWatchedFileInDir(dir: string): boolean {
    for (const file of this.watchedFiles) {
      if (dirname(file) === dir) {
        return true
      }
    }
    return false
  }

  private matchesPrimary(name: string | undefined): boolean {
    if (name === undefined) {
      return true
    }
    // Deliberately ignore `${primaryBase}-shm`: macOS emits `-shm` events on read-only WAL opens.
    if (name === this.primaryBase || name === `${this.primaryBase}-wal` || name === this.primaryStem) {
      return true
    }
    if (this.watchedFiles.has(join(this.primaryDir, name))) {
      return true
    }
    for (const laneId of this.unavailableLanes) {
      if (name.includes(laneId)) {
        return true
      }
    }
    return false
  }

  private enablePolling(): void {
    if (this.isStopped() || this.pollTimer !== undefined) {
      return
    }
    const poll = async (): Promise<void> => {
      if (this.isStopped() || this.pollingInFlight) {
        return
      }
      this.pollingInFlight = true
      try {
        const filePaths = new Set([...this.watchedFiles, `${this.targetPath}-wal`])
        const activeKeys = new Set<string>()
        let changed = false
        for (const file of filePaths) {
          activeKeys.add(file)
          const stamp = await fileStampKey(file)
          const prev = this.polledStamps.get(file)
          this.polledStamps.set(file, stamp)
          if (prev !== undefined && prev !== stamp) {
            changed = true
          }
        }
        if (this.projectDir) {
          for (const laneId of this.unavailableLanes) {
            const childDir = join(this.projectDir, laneId)
            const key = `dir:${childDir}`
            activeKeys.add(key)
            const stamp = await dirEntryStampKey(childDir)
            const prev = this.polledStamps.get(key)
            this.polledStamps.set(key, stamp)
            if (prev !== undefined && prev !== stamp) {
              changed = true
            }
          }
        }
        for (const key of this.polledStamps.keys()) {
          if (!activeKeys.has(key)) {
            this.polledStamps.delete(key)
          }
        }
        if (changed && !this.isStopped()) {
          this.onChange()
        }
      } finally {
        this.pollingInFlight = false
      }
    }
    void poll()
    this.pollTimer = setInterval(() => {
      void poll()
    }, this.pollIntervalMs)
    this.pollTimer.unref()
  }

  private watchDirectory(dir: string): void {
    if (this.isStopped() || this.watchers.has(dir)) {
      return
    }
    try {
      const watcher = this.watchFn(dir, (_eventType, filename) => {
        if (this.isStopped()) {
          return
        }
        const name = decodeFilename(filename)
        if (dir === this.primaryDir) {
          if (!this.matchesPrimary(name)) {
            return
          }
          if (name === this.primaryStem) {
            void this.probeSubagentDirs()
          }
        } else if (dir === this.projectDir && !this.hasWatchedFileInDir(dir)) {
          if (this.unavailableLanes.size === 0 || (name !== undefined && !this.unavailableLanes.has(name))) {
            return
          }
          void this.probeUnavailableDirs()
        } else if (dir === join(this.primaryDir, this.primaryStem)) {
          void this.probeSubagentDirs()
        }
        this.onChange()
      })
      watcher.on('error', () => {
        if (this.watchers.get(dir) === watcher) {
          this.watchers.delete(dir)
        }
        closeQuietly(watcher)
        this.enablePolling()
      })
      this.watchers.set(dir, watcher)
    } catch {
      this.enablePolling()
    }
  }

  private reconcile(): void {
    if (this.isStopped()) {
      return
    }
    const needed = new Set<string>([this.primaryDir])
    for (const file of this.watchedFiles) {
      needed.add(dirname(file))
    }
    for (const dir of this.subagentProbeDirs) {
      needed.add(dir)
    }
    if (this.unavailableLanes.size > 0 && this.projectDir) {
      needed.add(this.projectDir)
      for (const dir of this.unavailableChildDirs) {
        needed.add(dir)
      }
    }
    for (const dir of needed) {
      this.watchDirectory(dir)
    }
    for (const [dir, watcher] of this.watchers) {
      if (!needed.has(dir)) {
        closeQuietly(watcher)
        this.watchers.delete(dir)
      }
    }
  }

  private async probeSubagentDirs(): Promise<void> {
    if (this.isStopped() || this.primaryStem.length === 0) {
      return
    }
    const stemDir = join(this.primaryDir, this.primaryStem)
    const found = new Set<string>()
    if (await isDirectory(stemDir)) {
      found.add(stemDir)
      const subagentsDir = join(stemDir, 'subagents')
      if (await isDirectory(subagentsDir)) {
        found.add(subagentsDir)
      }
    }
    if (this.isStopped()) {
      return
    }
    this.subagentProbeDirs.clear()
    for (const dir of found) {
      this.subagentProbeDirs.add(dir)
    }
    this.reconcile()
  }

  private async probeUnavailableDirs(): Promise<void> {
    if (this.isStopped() || !this.projectDir || this.unavailableLanes.size === 0) {
      this.unavailableChildDirs.clear()
      this.reconcile()
      return
    }
    const found = new Set<string>()
    for (const laneId of Array.from(this.unavailableLanes)) {
      const childDir = join(this.projectDir, laneId)
      if (await isDirectory(childDir)) {
        found.add(childDir)
      }
    }
    if (this.isStopped()) {
      return
    }
    this.unavailableChildDirs.clear()
    for (const dir of found) {
      this.unavailableChildDirs.add(dir)
    }
    this.reconcile()
  }

  sync(files: readonly string[], unavailableLanes: readonly string[]): void {
    this.watchedFiles.clear()
    this.watchedFiles.add(this.targetPath)
    for (const file of files) {
      this.watchedFiles.add(file)
    }
    this.unavailableLanes.clear()
    for (const laneId of unavailableLanes) {
      if (laneId.length > 0 && laneId !== '.' && laneId !== '..' && !/[/\\\0]/.test(laneId)) {
        this.unavailableLanes.add(laneId)
      }
    }
    for (const key of this.polledStamps.keys()) {
      if (!key.startsWith('dir:') && key !== `${this.targetPath}-wal` && !this.watchedFiles.has(key)) {
        this.polledStamps.delete(key)
      }
    }
    if (this.unavailableLanes.size === 0) {
      this.unavailableChildDirs.clear()
    }
    this.reconcile()
    void this.probeSubagentDirs()
    if (this.unavailableLanes.size > 0) {
      void this.probeUnavailableDirs()
    }
  }

  close(): void {
    if (this.isStopped()) {
      return
    }
    this.stopped = true
    if (this.pollTimer !== undefined) {
      clearInterval(this.pollTimer)
      this.pollTimer = undefined
    }
    for (const watcher of this.watchers.values()) {
      closeQuietly(watcher)
    }
    this.watchers.clear()
    this.polledStamps.clear()
  }
}
