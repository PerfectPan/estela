import type { SessionSummary } from "@rivus/agent-kit/transcript";
import type { ContentIndex } from "./content-index.ts";

export type IndexHead = {
  traceId: string;
  agent: string;
  path: string;
  size: number;
  mtimeMs: number;
  sessionId?: string;
  title?: string;
  cwd?: string;
  startedAt?: number;
  lastActiveAt?: number;
  firstPrompt?: string;
};
export type IndexCost =
  | { status: "no-usage"; prices: string }
  | { status: "none"; prices: string; unpriced: number }
  | { status: "priced"; prices: string; usd: number; unpriced: number };
export type StoredSummary = SessionSummary & { cost?: IndexCost };
export type IndexRow = IndexHead & { summary?: StoredSummary };
export type IndexSummary = IndexHead & { summary: StoredSummary; prompts: string[] };
export type SessionIndex = {
  readonly file: string;
  readonly content: Pick<ContentIndex, "has" | "put" | "search"> | undefined;
  rows: () => IndexRow[];
  remove: (traceIds: readonly string[]) => void;
  get: (traceId: string, size: number, mtimeMs: number) => StoredSummary | undefined;
  putHeads: (rows: readonly IndexHead[]) => void;
  putSummaries: (rows: readonly IndexSummary[]) => void;
  search: (query: string) => string[] | undefined;
  close: () => void;
};
export type SessionIndexHandle =
  | { status: "disabled"; readonly file: string }
  | { status: "unavailable"; readonly file: string; readonly reason: string }
  | ({ status: "open" } & SessionIndex);
export type OpenIndexOptions = {
  enabled?: boolean;
  file?: string;
  homeDir?: string;
  env?: Readonly<Record<string, string | undefined>>;
  summaryVersion: number;
};
