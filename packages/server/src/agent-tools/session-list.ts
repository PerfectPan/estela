import type { ListSessionsResult, SessionListRow } from "@rivus/estela-core";
import type * as z from "zod/mini";
import { compact, isRecordedTs } from "@rivus/estela-kernel";
import { pick } from "es-toolkit/object";
import type { SessionQuery } from "../catalog/rows.ts";
import type { listSessionsInput } from "./inputs.ts";
import * as b from "./bounds.ts";

export type SessionSource = {
  listSessions: (query: SessionQuery, redact: (text: string) => string) => Promise<ListSessionsResult>;
};
type SessionFilters = z.output<typeof listSessionsInput>;
type Verdict = "match" | "no" | "unsummarized";

const flagVerdict = (
  row: SessionListRow,
  pickVal: (r: Extract<SessionListRow, { state: "ready" }>) => number | undefined,
  wanted: boolean | undefined
): Verdict =>
  wanted === undefined
    ? "match"
    : row.state !== "ready"
      ? row.state === "pending"
        ? "unsummarized"
        : "no"
      : pickVal(row) !== undefined && pickVal(row)! > 0 === wanted
        ? "match"
        : "no";

function verdict(row: SessionListRow, f: SessionFilters): Verdict {
  if (
    (f.agent !== undefined && row.agent !== f.agent) ||
    (f.project !== undefined && !(row.project ?? "").toLowerCase().includes(f.project.toLowerCase())) ||
    (f.since !== undefined && row.lastActiveAt < Date.parse(f.since)) ||
    (f.until !== undefined && (isRecordedTs(row.startedAt) ? row.startedAt : row.lastActiveAt) > Date.parse(f.until))
  ) {
    return "no";
  }
  const c = flagVerdict(row, (r) => r.compactions, f.hasCompaction);
  const fl = flagVerdict(row, (r) => r.failedTools, f.hasFailedTools);
  return c === "no" || fl === "no" ? "no" : c === "unsummarized" || fl === "unsummarized" ? "unsummarized" : "match";
}

export async function listSessionPage(
  source: SessionSource,
  filters: SessionFilters & { query?: string },
  r: b.Redaction,
  waitMs = 5000
) {
  const sortRows = (listed: ListSessionsResult) => {
    const found = filters.query === undefined ? undefined : new Set(listed.matches ?? []);
    const [rows, unsummarized]: [SessionListRow[], string[]] = [[], []];
    for (const row of listed.rows) {
      const seen = !found || found.has(row.traceId) ? verdict(row, filters) : "no";
      if (seen === "match") {
        rows.push(row);
      } else if (seen === "unsummarized") {
        unsummarized.push(row.traceId);
      }
    }
    return { rows, unsummarized };
  };
  const deadline = Date.now() + waitMs;
  const asked: SessionQuery = compact({ promptsOnly: true as const, query: filters.query, cwd: filters.cwd });
  let listed = await source.listSessions(asked, r.text);
  const known = listed.agents.map((a) => a.id);
  if (filters.agent !== undefined && !known.includes(filters.agent)) {
    throw new TypeError(`unknown agent ${JSON.stringify(filters.agent)}; this server reads ${known.join(", ")}`);
  }
  let sorted = sortRows(listed);
  while (sorted.unsummarized.length > 0 && Date.now() < deadline) {
    await source.listSessions({ first: sorted.unsummarized.slice(0, 500), ...asked }, r.text);
    await new Promise((resolve) => setTimeout(resolve, 100));
    listed = await source.listSessions(asked, r.text);
    sorted = sortRows(listed);
  }
  const base = compact({
    total: sorted.rows.length,
    unsummarized: sorted.unsummarized.length || undefined,
    agents: listed.agents.map((a) => ({ id: a.id, sessions: a.count })),
    pricesVersion: listed.pricesVersion
  });
  return b.paginate(base, "sessions", sorted.rows, filters, 20, (row) => {
    const cut: b.CutPath[] = [];
    const c = (v: string | undefined, max: number, path: b.CutPath) => b.clip(v, max, path, cut, r);
    const head = {
      traceId: row.traceId,
      agent: row.agent,
      title: c(row.title, b.TITLE_CHARS, ["title"]),
      project: c(row.project, b.TITLE_CHARS, ["project"]),
      cwd: c(row.cwd, b.PATH_CHARS, ["cwd"]),
      startedAt: b.optIso(row.startedAt),
      lastActiveAt: b.iso(row.lastActiveAt),
      sizeBytes: row.sizeBytes,
      firstPrompt: c(row.firstPrompt, b.PROMPT_CHARS, ["firstPrompt"]),
      summary: row.state
    };
    const extra =
      row.state === "ready"
        ? {
            ...pick(row, b.SUMMARY_NUMBERS),
            costUsd: row.cost?.status === "priced" ? row.cost.usd : undefined,
            unpricedRequests: row.cost?.unpricedRequests
          }
        : row.state === "failed"
          ? {
              error: compact({
                reason: c(row.error.reason, b.PROMPT_CHARS, ["error", "reason"])!,
                file: c(row.error.file, b.PATH_CHARS, ["error", "file"]),
                line: row.error.line
              })
            }
          : {};
    return b.withCut(compact({ ...head, ...extra }), cut);
  });
}
