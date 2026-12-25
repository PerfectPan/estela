import { watch as fsWatch } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { isSafeLaneId } from "@rivus/estela-core";

export type DirWatcher = { close: () => void; on: (event: "error", listener: (error: Error) => void) => unknown };
export type WatchFactory = (
  dir: string,
  listener: (eventType: string, filename: string | Buffer | null) => void
) => DirWatcher;
export const defaultWatch: WatchFactory = (dir, listener) => fsWatch(dir, { persistent: false }, listener);

const closeQuietly = (w: DirWatcher): void => {
  try {
    w.close();
  } catch {
    // Ignore close errors during teardown or error recovery.
  }
};
const decodeName = (f: string | Buffer | null): string | undefined =>
  f === null ? undefined : (typeof f === "string" ? f : f.toString("utf8")) || undefined;
const isDir = (p: string): Promise<boolean> =>
  stat(p)
    .then((s) => s.isDirectory())
    .catch(() => false);
const fileKey = (p: string): Promise<string> =>
  stat(p)
    .then((i) => `${i.size}:${i.mtimeMs}`)
    .catch(() => "missing");
const dirKey = (d: string): Promise<string> =>
  readdir(d)
    .then((n) => n.toSorted().join("\0"))
    .catch(() => "missing");

/** Non-recursive directory watcher with stat-poll fallback; ignores `-shm` sidecar reads and probes late subagent dirs. */
export function createDirWatcher(opts: {
  readonly targetPath: string;
  readonly watchFn: WatchFactory;
  readonly pollIntervalMs: number;
  readonly onChange: () => void;
}) {
  const primaryDir = dirname(opts.targetPath);
  const parent = dirname(primaryDir);
  const projectDir = parent !== primaryDir ? parent : undefined;
  const primaryBase = basename(opts.targetPath);
  const primaryStem = basename(opts.targetPath, extname(opts.targetPath));
  const [watchedFiles, unavailableLanes, subagentDirs, unavailableDirs] = [
    new Set<string>(),
    new Set<string>(),
    new Set<string>(),
    new Set<string>()
  ];
  const [watchers, polledStamps] = [new Map<string, DirWatcher>(), new Map<string, string>()];
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let [polling, stopped] = [false, false];
  let reconcile = (): void => {};
  const isStopped = (): boolean => stopped;

  const matchesPrimary = (name: string | undefined): boolean =>
    name === undefined ||
    // Deliberately ignore `${primaryBase}-shm`: macOS emits `-shm` events on read-only WAL opens.
    name === primaryBase ||
    name === `${primaryBase}-wal` ||
    name === primaryStem ||
    watchedFiles.has(join(primaryDir, name)) ||
    [...unavailableLanes].some((id) => name.includes(id));

  const enablePolling = (): void => {
    if (isStopped() || pollTimer !== undefined) {
      return;
    }
    const poll = async (): Promise<void> => {
      if (isStopped() || polling) {
        return;
      }
      polling = true;
      try {
        const checks: [string, () => Promise<string>][] = [
          ...[...new Set([...watchedFiles, `${opts.targetPath}-wal`])].map((f): [string, () => Promise<string>] => [
            f,
            () => fileKey(f)
          ]),
          ...(projectDir
            ? [...unavailableLanes].map((id): [string, () => Promise<string>] => {
                const d = join(projectDir, id);
                return [`dir:${d}`, () => dirKey(d)];
              })
            : [])
        ];
        const activeKeys = new Set(checks.map(([k]) => k));
        let changed = false;
        for (const [key, read] of checks) {
          const [stamp, prev] = [await read(), polledStamps.get(key)];
          polledStamps.set(key, stamp);
          changed ||= prev !== undefined && prev !== stamp;
        }
        [...polledStamps.keys()].filter((k) => !activeKeys.has(k)).forEach((k) => polledStamps.delete(k));
        if (changed && !isStopped()) {
          opts.onChange();
        }
      } finally {
        polling = false;
      }
    };
    void poll();
    pollTimer = setInterval(() => void poll(), opts.pollIntervalMs);
    pollTimer.unref();
  };

  const probe = async (target: Set<string>, candidates: readonly string[]): Promise<void> => {
    const found: string[] = [];
    for (const dir of candidates) {
      if (await isDir(dir)) {
        found.push(dir);
      }
    }
    if (isStopped()) {
      return;
    }
    target.clear();
    found.forEach((d) => target.add(d));
    reconcile();
  };
  const probeSubagentDirs = (): Promise<void> => {
    if (isStopped() || !primaryStem) {
      return Promise.resolve();
    }
    const stemDir = join(primaryDir, primaryStem);
    return probe(subagentDirs, [stemDir, join(stemDir, "subagents")]);
  };
  const probeUnavailableDirs = (): Promise<void> =>
    probe(unavailableDirs, !isStopped() && projectDir ? [...unavailableLanes].map((id) => join(projectDir, id)) : []);

  const watchDir = (dir: string): void => {
    if (isStopped() || watchers.has(dir)) {
      return;
    }
    try {
      const watcher = opts.watchFn(dir, (_eventType, filename) => {
        if (isStopped()) {
          return;
        }
        const name = decodeName(filename);
        if (dir === primaryDir) {
          if (!matchesPrimary(name)) {
            return;
          }
          if (name === primaryStem) {
            void probeSubagentDirs();
          }
        } else if (dir === projectDir && ![...watchedFiles].some((f) => dirname(f) === dir)) {
          if (unavailableLanes.size === 0 || (name !== undefined && !unavailableLanes.has(name))) {
            return;
          }
          void probeUnavailableDirs();
        } else if (dir === join(primaryDir, primaryStem)) {
          void probeSubagentDirs();
        }
        opts.onChange();
      });
      watcher.on("error", () => {
        if (watchers.get(dir) === watcher) {
          watchers.delete(dir);
        }
        closeQuietly(watcher);
        enablePolling();
      });
      watchers.set(dir, watcher);
    } catch {
      enablePolling();
    }
  };

  reconcile = (): void => {
    if (isStopped()) {
      return;
    }
    const needed = new Set<string>([
      primaryDir,
      ...[...watchedFiles].map(dirname),
      ...subagentDirs,
      ...(unavailableLanes.size > 0 && projectDir ? [projectDir, ...unavailableDirs] : [])
    ]);
    needed.forEach(watchDir);
    [...watchers.entries()]
      .filter(([d]) => !needed.has(d))
      .forEach(([d, w]) => {
        closeQuietly(w);
        watchers.delete(d);
      });
  };

  return {
    sync(files: readonly string[], nextUnavailable: readonly string[]): void {
      watchedFiles.clear();
      watchedFiles.add(opts.targetPath);
      files.forEach((f) => watchedFiles.add(f));
      unavailableLanes.clear();
      nextUnavailable.filter(isSafeLaneId).forEach((id) => unavailableLanes.add(id));
      [...polledStamps.keys()]
        .filter((k) => !k.startsWith("dir:") && k !== `${opts.targetPath}-wal` && !watchedFiles.has(k))
        .forEach((k) => polledStamps.delete(k));
      if (unavailableLanes.size === 0) {
        unavailableDirs.clear();
      }
      reconcile();
      void probeSubagentDirs();
      if (unavailableLanes.size > 0) {
        void probeUnavailableDirs();
      }
    },
    close(): void {
      if (isStopped()) {
        return;
      }
      stopped = true;
      clearInterval(pollTimer);
      pollTimer = undefined;
      watchers.forEach(closeQuietly);
      watchers.clear();
      polledStamps.clear();
    }
  };
}
