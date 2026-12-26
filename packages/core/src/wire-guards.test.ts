import { describe, expect, it } from "vite-plus/test";
import { evOf, traceOf } from "../test/support/store-fixture.ts";
import {
  decodeReportExport,
  isEventDetail,
  isTraceViewAppend,
  isTraceViewResult,
  reportExportPayloadSchema
} from "./wire-guards.ts";

const validView = () => ({
  kind: "full",
  traceId: "t1",
  bytes: 128,
  summary: { events: 1 },
  trace: traceOf([evOf("e0", 0, "hello")]),
  revision: 2
});

const validAppend = () => ({
  kind: "append",
  traceId: "t1",
  baseRevision: 1,
  revision: 2,
  events: [evOf("e1", 1, "world")],
  session: { id: "s1" },
  agents: [{ id: "main" }],
  skipped: [],
  sourceFiles: ["/logs/a.jsonl"],
  summary: { events: 2 },
  bytes: 256
});

describe("wire guards", () => {
  it("validates full trace view envelopes and inner traces", () => {
    expect(isTraceViewResult(validView())).toBe(true);
    const noRev = { ...validView() };
    delete (noRev as { revision?: number }).revision;
    expect(isTraceViewResult(noRev)).toBe(true);

    expect(isTraceViewResult(null)).toBe(false);
    expect(isTraceViewResult({ ...validView(), kind: "append" })).toBe(false);
    expect(isTraceViewResult({ ...validView(), bytes: "128" })).toBe(false);
    expect(isTraceViewResult({ ...validView(), summary: null })).toBe(false);
    expect(isTraceViewResult({ ...validView(), trace: { schema: "other" } })).toBe(false);
  });

  it("validates append deltas", () => {
    expect(isTraceViewAppend(validAppend())).toBe(true);
    expect(
      isTraceViewAppend({
        ...validAppend(),
        view: { maxString: 4096, fitted: false, withinBudget: true }
      })
    ).toBe(true);

    expect(isTraceViewAppend(undefined)).toBe(false);
    expect(isTraceViewAppend({ ...validAppend(), kind: "full" })).toBe(false);
    expect(isTraceViewAppend({ ...validAppend(), baseRevision: "1" })).toBe(false);
    expect(isTraceViewAppend({ ...validAppend(), events: [{ bad: true }] })).toBe(false);
    expect(isTraceViewAppend({ ...validAppend(), sourceFiles: [123] })).toBe(false);
  });

  it("validates available and unavailable event details", () => {
    const base = evOf("e0", 0, "hello");
    expect(isEventDetail({ ...base, originalStatus: "available", original: { raw: true } })).toBe(true);
    expect(isEventDetail({ ...base, originalStatus: "available" })).toBe(true);
    expect(isEventDetail({ ...base, originalStatus: "unavailable", reason: "missing file" })).toBe(true);

    expect(isEventDetail(base)).toBe(false);
    expect(isEventDetail({ ...base, originalStatus: "unavailable" })).toBe(false);
    expect(isEventDetail({ ...base, originalStatus: "other" })).toBe(false);
    expect(isEventDetail({ originalStatus: "available" })).toBe(false);
  });

  it("decodes valid report exports and rejects malformed payloads", () => {
    const payload = {
      filename: "estela-report-s1.html",
      html: "<!doctype html>",
      truncated: false,
      events: 3,
      total: 3
    };
    expect(decodeReportExport(payload)).toEqual(payload);
    expect(reportExportPayloadSchema.parse(payload)).toEqual(payload);

    expect(() => decodeReportExport(null)).toThrow("invalid report export payload");
    expect(() => decodeReportExport({ ...payload, filename: "" })).toThrow("invalid report export payload");
    expect(() => decodeReportExport({ ...payload, html: "" })).toThrow("invalid report export payload");
    expect(() => decodeReportExport({ ...payload, events: 1.5 })).toThrow("invalid report export payload");
    expect(() => decodeReportExport({ ...payload, truncated: "no" })).toThrow("invalid report export payload");
  });
});
