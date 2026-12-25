import { homedir } from "node:os";
import { win32 } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { homeRedaction, serverRedaction } from "./redaction.ts";

describe("homeRedaction and serverRedaction", () => {
  it("hides homes/secrets, disambiguates colliding keys (#2/#2#2) in O(n), protects __proto__, and orders nested homes longest-first", () => {
    const r = homeRedaction("/u/me");
    expect(r.text("open /u/me/notes.md with sk-abcdefghijklmnop")).toBe("open ~/notes.md with [redacted]");
    expect(r.value({ ["/u/me/key"]: ["/u/me/notes.md", 1, undefined], keep: "/u/metrics/x" })).toEqual({
      "~/key": ["~/notes.md", 1, undefined],
      keep: "/u/metrics/x"
    });

    const colliding = {
      "/u/me/sk-aaaaaaaaaaaaaaaa/x.ts": 1,
      "/u/me/sk-bbbbbbbbbbbbbbbb/x.ts": 2,
      "/u/me/sk-cccccccccccccccc/x.ts#2": 3,
      "sk-dddddddddddddddd": 4,
      "sk-eeeeeeeeeeeeeeee": 5,
      nested: [{ "/u/me/sk-aaaaaaaaaaaaaaaa/y.ts": "a", "/u/me/sk-ffffffffffffffff/y.ts": "b" }]
    };
    const shown = r.value(colliding);
    expect(shown).toEqual({
      "~/[redacted]/x.ts": 1,
      "~/[redacted]/x.ts#2": 2,
      "~/[redacted]/x.ts#2#2": 3,
      "[redacted]": 4,
      "[redacted]#2": 5,
      nested: [{ "~/[redacted]/y.ts": "a", "~/[redacted]/y.ts#2": "b" }]
    });
    expect(r.value(shown)).toEqual(shown);

    const proto = r.value<Record<string, string>>(JSON.parse('{"/u/me/sk-aaaaaaaaaaaaaaaa/__proto__":"/u/me/x"}'));
    expect(Object.getPrototypeOf(proto)).toBe(Object.prototype);
    expect(Object.entries(proto)).toEqual([["~/[redacted]/__proto__", "~/x"]]);

    const count = 3000;
    const many = Object.fromEntries(Array.from({ length: count }, (_, i) => [`/u/me/sk-aaaaaaaa${i}/x.ts`, i]));
    const has = vi.spyOn(Set.prototype, "has");
    try {
      expect(Object.keys(r.value(many)).at(-1)).toBe(`~/[redacted]/x.ts#${count}`);
      expect(has.mock.calls.length).toBeLessThan(count * 100);
    } finally {
      has.mockRestore();
    }

    const multi = homeRedaction("/u/me", "/srv/agents");
    expect(multi.value({ "/u/me/sk-aaaaaaaaaaaaaaaa/a": 1, "/srv/agents/sk-aaaaaaaaaaaaaaaa/a": 2 })).toEqual({
      "~/[redacted]/a": 1,
      "~/[redacted]/a#2": 2
    });
    expect(multi.text("a\\/u\\/me\\/a.json file:///srv/agents/b.json /srv/agents-old")).toBe(
      "a~\\/a.json file://~/b.json /srv/agents-old"
    );
    for (const n of [homeRedaction("/srv/u", "/srv/u/alice"), homeRedaction("/srv/u/alice", "/srv/u")]) {
      expect(n.text("in /srv/u/alice/n and /srv/u/bob/n, /srv/u")).toBe("in ~/n and ~/bob/n, ~");
    }
    const winHome = win32.join("C:\\Users", "runner");
    const winR = homeRedaction(winHome);
    expect(winR.text(`${winHome}/sk-aaaaaaaaaaaaaaaa/x.ts`)).toBe("~/[redacted]/x.ts");
    expect(winR.text(win32.join(winHome, "sk-aaaaaaaaaaaaaaaa", "x.ts"))).toBe("~\\[redacted]\\x.ts");
    expect(serverRedaction("/u/p").text(`from /u/p/a and ${homedir()}/.ssh/id_rsa`)).toBe("from ~/a and ~/.ssh/id_rsa");
  });
});
