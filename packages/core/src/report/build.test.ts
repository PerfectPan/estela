import type { EventOf, Trace } from "@rivus/estela-kernel";
import type { ReportInput } from "./build.ts";
import type { TraceStore } from "../store/trace-store.ts";
import { cloneDeepWith } from "es-toolkit/object";
import { describe, expect, it } from "vite-plus/test";
import { fixture, HOME, redact, u, zstdOf } from "../../test/support/store-fixture.ts";
import { loadedReport } from "./build.ts";

const rep = (store: TraceStore, opts: Partial<ReportInput> = {}) => loadedReport(store, "a", { redact, ...opts });

async function plainReport(count: number, text: (i: number) => string, opts: Partial<ReportInput> = {}) {
  const f = fixture();
  f.log(
    "a",
    Array.from({ length: count }, (_, i) => u(`e${i}`, text(i)))
  );
  return rep(f.store().store, opts);
}

describe("buildReport", () => {
  it("always redacts view/events/originals, honors locale/maxString, and enforces maxEvents/maxBytes", async () => {
    const r = await plainReport(3, (i) => `${HOME}/src/file-${i}.ts`, { locale: "zh-CN" });
    expect(JSON.stringify(r)).not.toContain(HOME);
    expect(r.events.map((e) => e.id)).toEqual(["e0", "e1", "e2"]);
    expect(r.events[0]).toMatchObject({ originalStatus: "available", original: { text: "~/src/file-0.ts" } });
    expect(r).toMatchObject({ total: 3, truncated: false, locale: "zh-CN" });

    const f = fixture();
    f.log("a", [u("e0", "x".repeat(1000))]);
    const capped = await rep(f.store({ maxString: 256 }).store);
    expect(capped.trace.events[0]!.payload).toEqual({ text: "x".repeat(256), $truncated: [["text"]] });
    expect(capped.trace.view?.maxString).toBe(256);

    const byCount = await plainReport(12, () => "x", { maxEvents: 5 });
    expect(byCount.events.map((e) => e.id)).toEqual(["e0", "e1", "e2", "e3", "e4"]);
    expect(byCount).toMatchObject({ total: 12, truncated: true });
    expect(byCount.trace.events).toHaveLength(12);

    const probe = await plainReport(10, () => "y".repeat(1000));
    const unit = JSON.stringify(probe.events[9]).length;
    const byBytes = await plainReport(10, () => "y".repeat(1000), { maxBytes: unit * 3 + 2 });
    expect([byBytes.events.length, byBytes.truncated]).toEqual([3, true]);
  });

  it("aliases colliding/cut ids independently of server redaction, isolates one snapshot, and handles zstd/reread errors", async () => {
    const other = "/srv/agents";
    const hide = (t: string) => t.replaceAll(HOME, "~").replaceAll(other, "~");
    const both = {
      value: <T>(v: T): T => cloneDeepWith(v, (x) => (typeof x === "string" ? hide(x) : undefined)),
      text: hide
    };
    const f = fixture();
    f.log("a", [u(`${HOME}/evt`, "first"), u(`${other}/evt`, "second")]);
    for (const server of [undefined, redact]) {
      const r = await loadedReport(f.store(server ? { redact: server } : {}).store, "a", { redact: both });
      expect(r.trace.events.map((e) => e.id)).toEqual(["@e0", "@e1"]);
      expect(r.events.map((e) => [e.id, e.payload.text])).toEqual([
        ["@e0", "first"],
        ["@e1", "second"]
      ]);
      expect(JSON.stringify(r)).not.toContain(HOME);
      expect(JSON.stringify(r)).not.toContain(other);
    }

    const summary = `${HOME}/ids/${"s".repeat(4100)}`;
    const f2 = fixture();
    f2.log("a", [u("e0", "before"), u("compact"), u(summary, "the summary")]);
    const parseCut = (file: string): Trace => {
      const t = f2.parse(file);
      const [b, c, s] = t.events as EventOf<"user">[];
      return { ...t, events: [b!, { ...c!, kind: "compaction", payload: { summaryEventId: summary } }, s!] };
    };
    const cut = await rep(f2.store({ parse: parseCut }).store);
    expect(cut.trace.events[2]!.id).toBe("@e2");
    expect(cut.trace.events[1]!.payload).toEqual({ summaryEventId: "@e2" });
    expect(cut.events[1]!.payload).toEqual({ summaryEventId: "@e2" });

    const f3 = fixture();
    f3.log("a", [u("e0", "first"), u(`${HOME}/ids/e1`, "second")]);
    for (const n of ["b", "c", "d"]) {
      f3.log(n, [u("u1", n)]);
    }
    let store!: TraceStore;
    let looks = 0;
    store = f3.store({
      resolve: (id) => {
        if (id === "a" && ++looks === 3) {
          f3.log("a", [u("e0", "fresh")]);
          for (const n of ["b", "c", "d"]) {
            const p = `/logs/${n}.jsonl`;
            void store.seed({ key: n, target: { path: p } }, { trace: f3.parse(p), canonical: true });
          }
        }
        return { key: id, target: { path: `/logs/${id}.jsonl` } };
      }
    }).store;
    await store.view("a");
    const snap = await rep(store);
    expect(looks).toBe(2);
    expect(snap.events.map((e) => [e.id, e.payload.text])).toEqual([
      ["e0", "first"],
      ["@e1", "second"]
    ]);

    const zstd = await rep(f3.store({ parse: (file) => zstdOf(f3.parse(file)), redact }).store);
    expect(zstd.events[1]).toMatchObject({ id: "@e1", originalStatus: "available", original: { id: "~/ids/e1" } });

    const file = `${HOME}/logs/a.jsonl`;
    f3.write(file, [u("e0", "x")]);
    let loads = 0;
    const failing = f3.store({
      redact,
      resolve: (id) => ({ key: id, target: { path: file } }),
      load: async (s) => {
        if (++loads > 1) {
          throw new Error(`cannot reread ${s.target.path}`);
        }
        return { trace: f3.parse(s.target.path), canonical: true };
      }
    }).store;
    await failing.view("a");
    await expect(rep(failing)).rejects.toThrow("cannot reread ~/logs/a.jsonl");
  });
});
