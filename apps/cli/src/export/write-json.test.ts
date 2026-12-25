import { homeRedaction, type HomeRedaction } from "@rivus/estela-server";
import { describe, expect, it } from "vite-plus/test";
import { writeJson, type JsonTarget } from "./write-json.ts";

const recorder = (): JsonTarget & { writes: string[]; text: () => string } => {
  const writes: string[] = [];
  return { writes, text: () => writes.join(""), writeFile: async (s) => void writes.push(s) };
};
const oneShot = (v: unknown, r?: HomeRedaction) => JSON.stringify(r ? r.value(v) : v, null, 2);

const samplePayload = () => ({
  msg: 'Exit 1\n"q" \t\\ \u0001 \u007f é 汉字 😀 \ud800',
  path: '{"path":"/u/me/notes.txt"}',
  arr: ["stop", {}, [], true, null, -0, 1e21, 0.1 + 0.2],
  misc: { empty: {}, undef: undefined, fn: () => "drop", date: new Date(0), map: new Map([["a", "/u/me"]]) },
  attrs: ["/u/me", "~me", "u/me", "/U/ME/", "sk-aaaaaaaaaaaaaaaa/x.ts", "sk-bbbbbbbbbbbbbbbb/x.ts"],
  tokens: ["sk-aaaaaaaaaaaaaaaa", "ghp_bbbbbbbbbbbbbbbb", "password=hunter2", "task-sk-cccccccc"]
});

describe("writeJson", () => {
  it("matches JSON.stringify with and without redaction and disambiguates colliding redacted keys", async () => {
    const colliding = {
      "/u/me": undefined,
      "~me": "second",
      "u/me": "third",
      inner: { "/u/me": "first", "~me": "second", other: { "~me": "only here" } },
      list: [{ "/u/me": "a" }, { "~me": "b", "/u/me": "c" }]
    };
    for (const redaction of [homeRedaction("/u/me"), undefined]) {
      const [payload, t1, t2] = [samplePayload(), recorder(), recorder()];
      await writeJson(t1, payload, { redaction });
      await writeJson(t2, colliding, { redaction });
      expect([t1.text(), t2.text()]).toEqual([oneShot(payload, redaction), oneShot(colliding, redaction)]);
      if (redaction) {
        expect(t1.text()).not.toMatch(/\/u\/me|sk-aaaaaaaaaaaaaaaa|hunter2/);
        const p = JSON.parse(t1.text()) as { path: string; attrs: string[]; tokens: string[] };
        expect(p.path).toBe('{"path":"~/notes.txt"}');
        expect(p.attrs).toEqual(["~", "~", "~", "~/", "[redacted]/x.ts", "[redacted]/x.ts"]);
        expect(p.tokens).toEqual(["[redacted]", "[redacted]", "password=[redacted]", "task-[redacted]"]);
        expect(JSON.parse(t2.text())).toEqual({
          "~#2": "second",
          "~#3": "third",
          inner: { "~": "first", "~#2": "second", other: { "~": "only here" } },
          list: [{ "~": "a" }, { "~": "b", "~#2": "c" }]
        });
      }
    }
  });

  it("chunks output around chunkChars, writes long leaves alone, and stops on write failure", async () => {
    const chunkChars = 64;
    const many = { spans: Array.from({ length: 300 }, (_, i) => ({ id: i, name: `chat m-${i}` })) };
    const t = recorder();
    await writeJson(t, many, { redaction: undefined, chunkChars });
    expect(t.text()).toBe(JSON.stringify(many, null, 2));
    expect([t.writes.length > 100, t.writes.every((w) => w.length < 2 * chunkChars)]).toEqual([true, true]);

    const leaf = "x".repeat(1000);
    const withLeaf = { spans: [{ id: 0, value: leaf }] };
    const leafy = recorder();
    await writeJson(leafy, withLeaf, { redaction: undefined, chunkChars });
    expect(leafy.text()).toBe(JSON.stringify(withLeaf, null, 2));
    expect(leafy.writes.filter((w) => w.length >= 2 * chunkChars)).toEqual([JSON.stringify(leaf)]);

    const failure = new Error("disk went away");
    let writes = 0;
    await expect(
      writeJson(
        {
          writeFile: async () => {
            if (++writes === 3) {
              throw failure;
            }
          }
        },
        samplePayload(),
        { redaction: undefined, chunkChars: 8 }
      )
    ).rejects.toBe(failure);
    expect(writes).toBe(3);
  });
});
