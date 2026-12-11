import type { LocaleRuntime, LocaleSnapshot } from '@deepseek-ai/dsh-client-locale/client'
import type { ThemeRuntime, ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'
import type { ComponentType } from 'react'
import type { CHANNEL, ChannelEndpoint, ChannelInput, ChannelResult } from '../contract/channel.ts'

export interface ClientRpcFailure {
  readonly code: string
  readonly message: string
  readonly details?: unknown
}

export type ClientRpcResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ClientRpcFailure }

export interface ClientRpc {
  call<E extends ChannelEndpoint>(
    channel: typeof CHANNEL,
    endpoint: E,
    payload: ChannelInput<E>,
    signal?: AbortSignal,
  ): Promise<ClientRpcResult<ChannelResult<E>>>
}

/** Minimal `ObservableSnapshot<T>` shape shared by dsh's session and event stores. */
interface ObservableSnapshotLike<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

/** Minimal `SessionEventChange` shape from `@deepseek-ai/dsh-api-session-controller`. */
type SessionEventChangeLike =
  | { readonly kind: 'replace'; readonly entries: readonly { readonly type: string }[] }
  | { readonly kind: 'prepend'; readonly entries: readonly { readonly type: string }[] }
  | { readonly kind: 'append'; readonly entries: readonly { readonly type: string }[] }
  | { readonly kind: 'settle-assistant' }

export interface SessionEventWindowLike {
  readonly entries: readonly { readonly type: string }[]
  readonly revision: number
  readonly change: SessionEventChangeLike
}

/** @internal */
export interface SessionSnapshotLike {
  readonly running: boolean
  readonly openState: string
}

export interface SessionBindingLike {
  readonly sessionId: string
  readonly session: ObservableSnapshotLike<SessionSnapshotLike>
  readonly eventSource: ObservableSnapshotLike<SessionEventWindowLike>
}

/** Minimal `ctx.sessions` slice injected from `@deepseek-ai/dsh-api-session-controller`. */
export interface ClientSessions {
  binding(id: string): SessionBindingLike | undefined
}

interface ConversationViewEntry<P> {
  readonly name: 'conversation.view'
  readonly id: string
  readonly order: number
  readonly label: string
  inject(sessionId: string): P
}

interface ClientSlots {
  inject(name: string, register: () => () => void): () => void
  register<P>(entry: ConversationViewEntry<P>, component: ComponentType<P>): () => void
}

export interface AppearanceContext {
  readonly theme: Pick<ThemeRuntime, 'getTheme'>
  readonly locale: Pick<LocaleRuntime, 'getLocale'>
  on(event: 'theme/change', listener: (snapshot: ThemeSnapshot) => void): () => void
  on(event: 'locale/change', listener: (snapshot: LocaleSnapshot) => void): () => void
  effect(callback: () => (() => void) | void, label?: string): () => void
}

export interface DshClientContext extends AppearanceContext {
  readonly slots: ClientSlots
  readonly connection: { readonly rpc: ClientRpc }
  readonly sessions?: ClientSessions
}
