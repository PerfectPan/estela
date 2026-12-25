import type { TranscriptEventKind } from "@rivus/agent-kit/transcript";
import * as z from "zod/mini";

/** Strict `zod/mini` tool input schemas (`docs/reference/mcp-tools.md`) shared by parsing and `inputJsonSchema`. */
const TRACE_ID = 'expected a trace id string from estela_list_sessions, or "current"';
const EVENT_ID = "expected a non-empty event id string";
const NON_NEGATIVE = "expected a non-negative integer";
const TIME =
  "expected an ISO 8601 date, or a date-time with Z or an offset, such as 2026-11-01 or 2026-11-01T09:30:00Z";
const EVENT_KINDS = [
  "user",
  "assistant",
  "reasoning",
  "tool_call",
  "tool_result",
  "request",
  "system",
  "compaction",
  "hook",
  "unknown"
] as const;
const COST_GROUPS = ["summary", "turn", "request"] as const;
const DATE_OR_ZONED = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

const obj = <T extends Record<string, z.core.$ZodType>>(shape: T) =>
  z.strictObject(shape, { error: "expected an object" });
const strRange = (min: number, max: number, error: string, d: string) =>
  z.string({ error }).check(z.minLength(min, { error }), z.maxLength(max, { error }), z.describe(d));
const eventIdField = (d: string) => strRange(1, 200, EVENT_ID, d);
const boundedInt = (min: number, max: number, error: string, d: string) =>
  z.optional(z.int({ error }).check(z.gte(min, { error }), z.lte(max, { error }), z.describe(d)));
const nonNeg = (d: string) =>
  z.optional(z.int({ error: NON_NEGATIVE }).check(z.gte(0, { error: NON_NEGATIVE }), z.describe(d)));
const limit = (max: number, fallback: number) =>
  boundedInt(
    1,
    max,
    `expected an integer from 1 to ${max}`,
    `Most items to return, default ${fallback}, at most ${max}. A page also ends early to keep the result under its size bound; \`nextOffset\` is then set.`
  );
const time = (d: string) =>
  z.optional(
    z.string({ error: TIME }).check(
      z.refine((v) => DATE_OR_ZONED.test(v) && !Number.isNaN(Date.parse(v)), { error: TIME }),
      z.describe(d)
    )
  );
const flag = (d: string) => z.optional(z.boolean({ error: "expected true or false" }).check(z.describe(d)));
const text = (max: number, d: string) => {
  const error = `expected a string of at most ${max} characters`;
  return z.optional(z.string({ error }).check(z.maxLength(max, { error }), z.describe(d)));
};
const traceId = z.optional(
  strRange(
    1,
    200,
    TRACE_ID,
    'Session to read: a traceId from estela_list_sessions or estela_search_sessions. Leave it out for "current", the session the server was started with (only `estela mcp <path>` and a dev server started with a path have one).'
  )
);
const eventId = eventIdField("An event id as another estela tool returned it, including the `@e<n>` form.");
const eventKind = z.enum(EVENT_KINDS, { error: `expected one of ${EVENT_KINDS.join(", ")}` }) satisfies z.ZodMiniType<
  TranscriptEventKind,
  TranscriptEventKind
>;
const offset = nonNeg(
  "Skip this many items; pass the previous result’s `nextOffset` to read the next page. Default 0."
);
const sessionFilters = {
  agent: text(64, "Only sessions of this agent, such as `claude-code`, `codex`, or `grok`."),
  project: text(
    500,
    "Only sessions whose project name (the last segment of the working directory) contains this text, ignoring case."
  ),
  cwd: text(
    1000,
    "Only sessions whose working directory is this directory or inside it. An absolute path, or one starting with `~`."
  ),
  since: time("Only sessions active at or after this time."),
  until: time("Only sessions that started at or before this time (their last activity when no start is recorded)."),
  hasCompaction: flag(
    "true: only sessions with at least one recorded compaction; false: only sessions that record compactions and have none."
  ),
  hasFailedTools: flag(
    "true: only sessions with at least one failed tool call; false: only sessions that record tool failures and have none."
  ),
  offset,
  limit: limit(50, 20)
};

export const listSessionsInput = obj(sessionFilters);
export const searchSessionsInput = obj({
  query: strRange(
    1,
    200,
    "expected a search text of 1 to 200 characters",
    "Text to find in session titles and the user’s own prompts (not in replies, tool output, or files). Matching ignores case."
  ),
  ...sessionFilters
});
export const sessionSummaryInput = obj({ traceId });
export const listTurnsInput = obj({ traceId, offset, limit: limit(100, 20) });
export const listRequestsInput = obj({
  traceId,
  lane: text(200, "Only requests on this lane (a lane id from estela_session_summary)."),
  turn: nonNeg("Only requests in this turn (`index` from estela_list_turns)."),
  offset,
  limit: limit(200, 50)
});
export const getEventInput = obj({
  traceId,
  eventId,
  maxChars: boundedInt(
    256,
    20_000,
    "expected an integer from 256 to 20000",
    "Longest string to return whole, default 2000, at most 20000. Longer strings are cut and listed in `truncated`."
  ),
  original: flag("Also return the record the event was read from, capped the same way. Default false.")
});
export const reconstructInput = obj({ traceId, eventId });
export const listEventsInput = obj({
  traceId,
  turn: nonNeg("Only events in this turn (`index` from estela_list_turns)."),
  request: z.optional(
    eventIdField("Only events of this model request (a request event id from estela_list_requests, including `@e<n>`).")
  ),
  lane: text(200, "Only events on this lane (a lane id from estela_session_summary)."),
  kind: z.optional(eventKind.check(z.describe("Only events of this kind."))),
  offset,
  limit: limit(200, 50)
});
export const diffContextInput = obj({
  traceId,
  beforeEventId: eventIdField(
    "First event id to compare (including `@e<n>`). The two ids may come in either order; the result runs from earlier to later."
  ),
  afterEventId: eventIdField("Second event id to compare, on the same lane (including `@e<n>`).")
});
export const sessionCostInput = obj({
  traceId,
  groupBy: z.optional(
    z
      .enum(COST_GROUPS, { error: `expected one of ${COST_GROUPS.join(", ")}` })
      .check(
        z.describe(
          'Breakdown to include: "summary" (session total and lanes, default), "turn" (paginated turns), or "request" (paginated requests).'
        )
      )
  ),
  lane: text(200, "Filter lanes, turns, or requests to this lane (a lane id from estela_session_summary)."),
  turn: nonNeg("Filter turns or requests to this turn (`index` from estela_list_turns)."),
  offset,
  limit: limit(200, 50)
});

export function inputJsonSchema(schema: z.ZodMiniType): Record<string, unknown> {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, { io: "input" });
  return rest;
}
export function parseToolInput<T extends z.ZodMiniType>(tool: string, schema: T, input: unknown): z.output<T> {
  const parsed = z.safeParse(schema, input ?? {});
  if (parsed.success) {
    return parsed.data;
  }
  const issue = parsed.error.issues[0];
  if (issue?.code === "unrecognized_keys") {
    throw new TypeError(
      `${tool}: unknown argument ${issue.keys
        .slice(0, 5)
        .map((k) => JSON.stringify(k.slice(0, 64)))
        .join(", ")}`
    );
  }
  const field = issue && issue.path.length > 0 ? `${issue.path.join(".")}: ` : "";
  throw new TypeError(`${tool}: ${field}${issue?.message ?? "invalid input"}`);
}
