import type { LocaleRuntime, LocaleSnapshot } from "@deepseek-ai/dsh-client-locale/client";
import type { ThemeRuntime, ThemeSnapshot } from "@deepseek-ai/dsh-client-ui-theme/client";
import type { ComponentType } from "react";
import type { CHANNEL, ChannelEndpoint, ChannelInput, ChannelResult } from "../contract/channel.ts";

export type ClientRpcFailure = { readonly code: string; readonly message: string; readonly details?: unknown };
export type ClientRpcResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ClientRpcFailure };
export interface ClientRpc {
  call<E extends ChannelEndpoint>(
    channel: typeof CHANNEL,
    endpoint: E,
    payload: ChannelInput<E>,
    signal?: AbortSignal
  ): Promise<ClientRpcResult<ChannelResult<E>>>;
}
type Observable<T> = { getSnapshot(): T; subscribe(listener: () => void): () => void };
export type SessionEventWindowLike = {
  readonly entries: readonly { readonly type: string }[];
  readonly revision: number;
  readonly change:
    | { readonly kind: "replace" | "prepend" | "append"; readonly entries: readonly { readonly type: string }[] }
    | { readonly kind: "settle-assistant" };
};
/** @internal */
export type SessionSnapshotLike = { readonly running: boolean; readonly openState: string };
type SessionBindingLike = {
  readonly sessionId: string;
  readonly session: Observable<SessionSnapshotLike>;
  readonly eventSource: Observable<SessionEventWindowLike>;
};
export type ClientSessions = { binding(id: string): SessionBindingLike | undefined };
export interface AppearanceContext {
  readonly theme: Pick<ThemeRuntime, "getTheme">;
  readonly locale: Pick<LocaleRuntime, "getLocale">;
  on(event: "theme/change", listener: (snapshot: ThemeSnapshot) => void): () => void;
  on(event: "locale/change", listener: (snapshot: LocaleSnapshot) => void): () => void;
  effect(callback: () => (() => void) | void, label?: string): () => void;
}
export interface DshClientContext extends AppearanceContext {
  readonly slots: {
    inject(name: string, register: () => () => void): () => void;
    register<P>(
      entry: { name: "conversation.view"; id: string; order: number; label: string; inject(sessionId: string): P },
      component: ComponentType<P>
    ): () => void;
  };
  readonly connection: { readonly rpc: ClientRpc };
  readonly sessions?: ClientSessions;
}
