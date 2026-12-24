import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { closeOnSignal } from "./close-on-signal.ts";

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const counts = () => SIGNALS.map((s) => process.listenerCount(s));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("closeOnSignal", () => {
  it("closes once, re-signals, survives close throws, exits on kill error, and unregisters cleanly", () => {
    const kill = vi.spyOn(process, "kill").mockImplementation(() => true);
    for (const signal of SIGNALS) {
      const before = counts();
      const close = vi.fn<() => void>();
      closeOnSignal(close);
      expect(counts()).toEqual(before.map((n) => n + 1));
      process.emit(signal);
      expect(close).toHaveBeenCalledTimes(1);
      expect(kill).toHaveBeenCalledWith(process.pid, signal);
      expect(counts()).toEqual(before);
    }
    closeOnSignal(() => {
      throw new Error("database is locked");
    });
    process.emit("SIGTERM");
    expect(kill).toHaveBeenCalledWith(process.pid, "SIGTERM");

    kill.mockImplementation(() => {
      throw new Error("kill ENOSYS");
    });
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    closeOnSignal(() => {});
    process.emit("SIGHUP");
    expect(exit).toHaveBeenCalledWith(129);

    const before = counts();
    const close = vi.fn<() => void>();
    closeOnSignal(close)();
    expect(counts()).toEqual(before);
    expect(close).not.toHaveBeenCalled();
  });
});
