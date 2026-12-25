import { constants } from "node:os";
import process from "node:process";

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** Runs `close` on termination signals so pending index batches flush, then re-raises the signal. */
export function closeOnSignal(close: () => void): () => void {
  const entries: [NodeJS.Signals, () => void][] = [];
  const remove = (): void => {
    for (const [signal, handler] of entries) {
      process.off(signal, handler);
    }
  };
  for (const signal of SIGNALS) {
    const handler = (): void => {
      remove();
      try {
        close();
      } catch {
        // Index is a cache; still terminate on the received signal.
      }
      try {
        process.kill(process.pid, signal);
      } catch {
        process.exit(128 + constants.signals[signal]);
      }
    };
    entries.push([signal, handler]);
    process.on(signal, handler);
  }
  return remove;
}
