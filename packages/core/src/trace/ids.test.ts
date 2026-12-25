import { describe, expect, it } from "vite-plus/test";
import { evOf, traceOf } from "../../test/support/store-fixture.ts";
import { TraceIds } from "./ids.ts";

const trace = traceOf([evOf("u1", 0), { ...evOf("run rm -rf /", 1), agentId: "sub agent!" }, evOf("-Users-me-x", 2)], {
  agents: [{ id: "main" }, { id: "sub agent!", parentId: "main" }]
});

describe("TraceIds", () => {
  const ids = new TraceIds(trace, (id) => !id.includes("-Users-me"));

  it("aliases unsafe/redacted ids, resolves safely, and rewrites missing or alias-shaped refs", () => {
    expect(ids.events(["u1", "run rm -rf /", "-Users-me-x", "gone!"])).toEqual(["u1", "@e1", "@e2", "@e?"]);
    expect(["main", "sub agent!", "@l1", "no!"].map((x) => ids.lane(x))).toEqual(["main", "@l1", "@l?", "@l?"]);
    expect(["@e1", "u1", "run rm -rf /", "@e9"].map((x) => ids.findEvent(x))).toEqual([
      "run rm -rf /",
      "u1",
      undefined,
      undefined
    ]);
    expect(["@l1", "main", "other"].map((x) => ids.findLane(x))).toEqual(["sub agent!", "main", undefined]);
    expect(["@e1", "@e3", "@e?"].map((x) => ids.event(x))).toEqual(["@e?", "@e?", "@e?"]);
    expect(["u1", "gone!", "@e1", "@e?"].map((x) => ids.reference(x))).toEqual(["u1", "gone!", "@e?", "@e?"]);
    expect(["main", "no lane", "@l1"].map((x) => ids.laneReference(x))).toEqual(["main", "no lane", "@l?"]);

    const sneaky = new TraceIds({ ...trace, events: [evOf("@e1", 0), evOf("u1", 1)] }, () => true);
    expect([sneaky.event("@e1"), sneaky.findEvent("@e1"), sneaky.findEvent("@e0")]).toEqual(["@e0", "u1", "@e1"]);
    const dup = new TraceIds({ ...trace, events: [evOf("dup id", 0), evOf("u1", 1), evOf("dup id", 2)] }, () => true);
    expect([dup.event("dup id"), dup.findEvent("@e2"), dup.findEvent("@e0")]).toEqual(["@e2", "dup id", undefined]);
  });

  it("maps reconstruction surfaces for partial and unavailable results", () => {
    const partial = ids.surface({
      eventId: "run rm -rf /",
      completeness: "partial",
      unavailable: [],
      visibleIds: ["u1", "run rm -rf /", "-Users-me-x"],
      slots: [{ name: "system", status: "present", recordedBy: "-Users-me-x" }],
      tokens: [],
      removedIds: ["-Users-me-x"]
    });
    expect(partial).toEqual({
      eventId: "@e1",
      completeness: "partial",
      unavailable: [],
      visibleIds: ["u1", "@e1", "@e2"],
      slots: [{ name: "system", status: "present", recordedBy: "@e2" }],
      tokens: [],
      removedIds: ["@e2"]
    });
    const un = ids.surface({ eventId: "run rm -rf /", completeness: "unavailable", unavailable: ["event"] });
    expect(un).toEqual({ eventId: "@e1", completeness: "unavailable", unavailable: ["event"] });

    const rawSystem: Record<string, unknown> = JSON.parse(
      '{"type":"prompt_snapshot","text":"/work/app/secret","systemPromptSameAs":"run rm -rf /","__proto__":{"leak":"/work/app/proto"}}'
    );
    const sys = { ...evOf("u1", 0), kind: "system" as const, payload: rawSystem };
    const shownSys = ids.eventShown(sys);
    expect(Object.getPrototypeOf(shownSys.payload)).toBe(Object.prototype);
    expect(shownSys.payload.systemPromptSameAs).toBe("@e1");
    expect(Object.getOwnPropertyDescriptor(shownSys.payload, "__proto__")?.value).toEqual({ leak: "/work/app/proto" });
  });
});
