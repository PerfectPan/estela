import * as z from "zod/mini";
import type { ChannelEndpoint, ChannelErrorCode, ChannelResult } from "../contract/channel.ts";

export interface RpcFailureResult {
  readonly ok: false;
  readonly error: {
    readonly code: ChannelErrorCode;
    readonly message: string;
    readonly details: Record<string, never>;
  };
}
export type RpcHandlerResult<T = ChannelResult<ChannelEndpoint>> =
  | { readonly ok: true; readonly value: T }
  | RpcFailureResult;
export interface HostPeer {
  readonly principal?: { readonly kind?: unknown } | undefined;
}
export type RpcHandler = (
  endpoint: string,
  payload: unknown,
  signal: AbortSignal,
  peer: HostPeer | undefined
) => Promise<RpcHandlerResult>;
export interface HostConnectionRpc {
  handle: (channel: string, handler: RpcHandler) => (() => void | Promise<void>) | void;
}
export interface HostConnection {
  readonly rpc: HostConnectionRpc;
}
export interface HostSessionPersistence {
  stat: (
    sessionId: string,
    options?: { readonly signal?: AbortSignal }
  ) => Promise<{ readonly location?: { readonly kind?: string; readonly path?: string } } | undefined>;
}
/** @internal */
export type EffectDisposer = () => void | Promise<void>;
export interface HostContext {
  readonly connection: HostConnection;
  readonly sessionPersistence: HostSessionPersistence;
  readonly effect: (callback: () => EffectDisposer | void, label?: string) => unknown;
}

export const refusal = (code: ChannelErrorCode, message: string): RpcFailureResult => ({
  ok: false,
  error: { code, message, details: {} }
});

const rpcSchema = z.object({ handle: z.custom<HostConnectionRpc["handle"]>((v) => typeof v === "function") });

/** Reads `rpc` via prototype getter first so dsh 0.2.2-rc.5 binds routes in the plugin's `webServer` scope. */
export function resolveConnectionRpc(connection: HostConnection): HostConnectionRpc {
  const proto: unknown = Object.getPrototypeOf(connection);
  const desc = proto !== null ? Object.getOwnPropertyDescriptor(proto, "rpc") : undefined;
  const candidate: unknown = desc?.get?.call(connection) ?? connection.rpc;
  const parsed = z.parse(rpcSchema, candidate);
  return { handle: (channel, handler) => parsed.handle.call(candidate, channel, handler) };
}
