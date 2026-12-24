import type {
  EstelaRpcFunctions,
  ExportReportInput,
  ExportReportResult,
  ListSessionsQuery,
  ListSessionsResult,
  TraceStore
} from "@rivus/estela-core";
import type { RpcDefinitionsToFunctionsWithNamespace } from "devframe/rpc";
import { NAMESPACE, REPORT_LOCALES } from "@rivus/estela-core";
import { defineRpcFunction } from "devframe";
import * as z from "zod/mini";
import { createFollowTrace, type TraceFollowSource } from "./trace-follow.ts";
import { createTraceFunctions, parseInput } from "./trace-view.ts";

/** @internal */
export { SUBSCRIBE_GRACE_MS } from "./trace-view.ts";
export type { TraceFollowHandle, TraceFollowSource } from "./trace-follow.ts";

export type ServerServices = {
  store: TraceStore;
  listSessions?: (input: ListSessionsQuery) => Promise<ListSessionsResult>;
  exportReport?: (input: ExportReportInput) => Promise<ExportReportResult>;
  followTrace?: TraceFollowSource;
};

const QUERY = "list-sessions: query must be a string of at most 1000 characters";
const SINCE = "list-sessions: since must be a non-negative integer";
const FIRST = "list-sessions: first must be an array of at most 500 trace ids";
const listSessionsQuery = z.nullish(
  z.object(
    {
      query: z.optional(z.string({ error: QUERY }).check(z.maxLength(1000, { error: QUERY }))),
      since: z.optional(z.int({ error: SINCE }).check(z.nonnegative({ error: SINCE }))),
      first: z.optional(z.array(z.string({ error: FIRST }), { error: FIRST }).check(z.maxLength(500, { error: FIRST })))
    },
    { error: "list-sessions: expected an object" }
  )
);
const NEEDS_TRACE_ID = "export-report needs a trace id";
const exportReportInput = z.object(
  {
    traceId: z.string({ error: NEEDS_TRACE_ID }).check(z.minLength(1, { error: NEEDS_TRACE_ID })),
    locale: z.unknown()
  },
  { error: NEEDS_TRACE_ID }
);
const reportLocale = z.enum(REPORT_LOCALES);

export function createServerFunctions(services: ServerServices) {
  const { loadTrace, getTraceView, getEvent, reconstructAt } = createTraceFunctions(services.store);
  const listSessions = defineRpcFunction({
    name: "list-sessions",
    type: "query",
    jsonSerializable: true,
    setup: () => ({
      handler: async (input: ListSessionsQuery = {}): Promise<ListSessionsResult> => {
        if (!services.listSessions) {
          throw new Error("list-sessions is not available");
        }
        return services.listSessions(parseInput(listSessionsQuery, input) ?? {});
      }
    })
  });
  const exportReport = defineRpcFunction({
    name: "export-report",
    type: "action",
    jsonSerializable: true,
    setup: () => ({
      handler: async (input: ExportReportInput): Promise<ExportReportResult> => {
        if (!services.exportReport) {
          throw new Error("export-report is available only on the dev server");
        }
        const { traceId, locale } = parseInput(exportReportInput, input, Error);
        return services.exportReport({ traceId, locale: z.safeParse(reportLocale, locale).data });
      }
    })
  });
  return [
    listSessions,
    loadTrace,
    getTraceView,
    getEvent,
    reconstructAt,
    exportReport,
    createFollowTrace(services.followTrace)
  ] as const;
}

type ServerFunctions = ReturnType<typeof createServerFunctions>;
type _ServerMatchesProtocol =
  RpcDefinitionsToFunctionsWithNamespace<typeof NAMESPACE, ServerFunctions> extends EstelaRpcFunctions ? true : never;
const _protocolCheck: _ServerMatchesProtocol = true;
void Boolean(_protocolCheck);

declare module "devframe" {
  interface DevframeRpcServerFunctions extends EstelaRpcFunctions {}
}
