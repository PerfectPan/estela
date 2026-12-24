import type { AgentProgress } from "@rivus/estela-server";
import { log, progress } from "@clack/prompts";
import { isPlainOutput } from "./terminal.ts";

const count = (a: AgentProgress): string => `${a.read}/${a.total ?? (a.done ? a.read : "…")}`;

function formatIndexLine(a: Extract<AgentProgress, { done: true }>): string {
  const bad = a.unreadable ? `, could not read ${a.unreadable}` : "";
  if (a.checked) {
    return `${a.name}: 0 files, checked ${a.checked}${bad}`;
  }
  if (a.unreadable && a.total === undefined) {
    return `${a.name}: ${a.read === 0 ? "0 files" : `${a.read} files read`}${bad}`;
  }
  return `${a.name}: ${count(a)} files read${bad}`;
}

const formatTick = (a: AgentProgress): string =>
  a.done && (a.checked || (a.unreadable && a.total === undefined))
    ? `${a.name} ${a.unreadable ? a.read : 0}`
    : `${a.name} ${count(a)}`;

export function startSessionIndex(): {
  tick: (agents: readonly AgentProgress[]) => void;
  finish: () => void;
  cancel: () => void;
} {
  let latest: readonly AgentProgress[] = [];
  if (isPlainOutput()) {
    const printed = new Set<string>();
    const printDone = (): void => {
      for (const a of latest) {
        if (a.done && !printed.has(a.name)) {
          printed.add(a.name);
          process.stdout.write(`${formatIndexLine(a)}\n`);
        }
      }
    };
    return {
      tick(agents) {
        latest = agents;
        printDone();
      },
      finish: printDone,
      cancel() {}
    };
  }
  let bar: ReturnType<typeof progress> | undefined;
  let [advanced, last] = [0, 0];
  const label = (list: readonly AgentProgress[]): string => `Session index · ${list.map(formatTick).join(" · ")}`;
  return {
    tick(agents) {
      latest = agents;
      if (!bar) {
        bar = progress({ max: Math.max(agents.length, 1) });
        bar.start("Session index");
      }
      const finished = agents.filter((a) => a.done).length;
      const now = Date.now();
      if (finished === advanced && now - last < 80) {
        return;
      }
      last = now;
      if (finished > advanced) {
        bar.advance(finished - advanced, label(agents));
        advanced = finished;
      } else {
        bar.message(label(agents));
      }
    },
    finish: () => void (bar?.stop(label(latest)), (bar = undefined)),
    cancel: () => void (bar?.cancel("Session index failed"), (bar = undefined))
  };
}

export function sayIndexFromCache(agents: readonly { name: string; count: number }[]): void {
  if (isPlainOutput()) {
    process.stdout.write(`${agents.map((a) => `${a.name}: ${a.count} sessions from the index`).join("\n")}\n`);
  } else {
    log.step(`Session index · ${agents.map((a) => `${a.name} ${a.count}`).join(" · ")} · from the index, refreshing`);
  }
}
