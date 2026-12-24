import { builtinProviders, type Provider } from "@rivus/agent-kit/providers";
import type { SessionAdapter, SessionAdapters } from "@rivus/agent-kit/sessions";

export const builtinAdapters: SessionAdapters = Object.fromEntries(
  builtinProviders.flatMap((provider) => (provider.sessions ? [[provider.id, provider.sessions]] : []))
);

const PRODUCT_NAMES: Partial<Record<string, string>> = { opencode: "OpenCode", zcode: "ZCode" };
export const adapterDisplayName = (adapter: SessionAdapter): string =>
  PRODUCT_NAMES[adapter.agent] ?? adapter.displayName;

// Agents storing every session in one SQLite DB: catalog includes sessionId in traceId and keys rows by session lastActiveAt.
const DATABASE_AGENTS: ReadonlySet<string> = new Set(["opencode", "zcode", "dim", "goose", "kilo"]);
export const keepsSessionsInDatabase = (agent: string): boolean => DATABASE_AGENTS.has(agent);

export const sessionProviders = (adapters: SessionAdapters): Provider[] =>
  Object.values(adapters).flatMap((adapter) => (adapter ? [{ id: adapter.agent, sessions: adapter }] : []));
