export type SummaryQueueOptions<T> = {
  concurrency: number;
  key: (job: T) => string;
  rank: (job: T) => number;
  heavy: (job: T) => boolean;
  run: (job: T) => Promise<void>;
};

export class SummaryQueue<T> {
  private readonly waiting: T[] = [];
  private active = 0;
  private heavyActive = false;
  private mode: "paused" | "running" | "stopped";
  private readonly idleWaiters: (() => void)[] = [];
  private readonly options: SummaryQueueOptions<T>;
  constructor(options: SummaryQueueOptions<T>, paused = false) {
    this.options = options;
    this.mode = paused ? "paused" : "running";
  }
  get size(): number {
    return this.waiting.length + this.active;
  }
  resume(): void {
    if (this.mode !== "stopped") {
      this.mode = "running";
      this.pump();
    }
  }
  add(jobs: readonly T[]): void {
    if (this.mode === "stopped") {
      return;
    }
    this.waiting.push(...jobs);
    this.waiting.sort((a, b) => this.options.rank(b) - this.options.rank(a));
    this.pump();
  }
  prioritize(keys: readonly string[]): void {
    const order = new Map(keys.map((k, i) => [k, i]));
    const front = this.waiting.filter((j) => order.has(this.options.key(j)));
    if (!front.length) {
      return;
    }
    front.sort((a, b) => order.get(this.options.key(a))! - order.get(this.options.key(b))!);
    this.waiting.splice(
      0,
      this.waiting.length,
      ...front,
      ...this.waiting.filter((j) => !order.has(this.options.key(j)))
    );
    this.pump();
  }
  whenIdle(): Promise<void> {
    this.resume();
    return this.mode === "stopped" || this.size === 0
      ? Promise.resolve()
      : new Promise((r) => this.idleWaiters.push(r));
  }
  stop(): void {
    this.mode = "stopped";
    this.waiting.length = 0;
    this.idleWaiters.splice(0).forEach((r) => r());
  }
  private pump(): void {
    if (this.mode !== "running") {
      return;
    }
    while (this.waiting.length > 0 && this.active < this.options.concurrency && !this.heavyActive) {
      const next = this.waiting[0]!;
      const heavy = this.options.heavy(next);
      if (heavy && this.active > 0) {
        break;
      }
      this.waiting.shift();
      this.active += 1;
      this.heavyActive = heavy;
      void this.options
        .run(next)
        .catch(() => {})
        .finally(() => {
          this.active -= 1;
          if (heavy) {
            this.heavyActive = false;
          }
          this.pump();
        });
    }
    if (this.size === 0) {
      this.idleWaiters.splice(0).forEach((r) => r());
    }
  }
}
