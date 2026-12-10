import { NoLogError, StaleError, type WorkspaceSource } from '@rivus/estela-web/embed'
import { CHANNEL } from '../contract/channel.ts'
import { decodeEventDetail, decodeTraceView, decodeTraceViewOrDelta } from '../contract/view-codec.ts'
import { createSessionFollower, type SessionFollowerOptions } from './follow.ts'
import type { ClientRpc, ClientRpcFailure, ClientRpcResult, ClientSessions } from './types.ts'

/** @internal Maps a `/estela` channel refusal to the error class `<estela-workspace>` expects. */
export function mapChannelFailure(failure: ClientRpcFailure): Error {
  const message = failure.message.length > 0 ? failure.message : failure.code
  if (failure.code === 'estela/no-log') {
    return new NoLogError(message)
  }
  if (failure.code === 'estela/stale') {
    return new StaleError(message)
  }
  return new Error(message)
}

function unwrapResult<T>(result: ClientRpcResult<T>): T {
  if (!result.ok) {
    throw mapChannelFailure(result.error)
  }
  return result.value
}

const MAX_OPEN_STALE_RETRIES = 3

/**
 * Builds the `WorkspaceSource` for one dsh session over `ctx.connection.rpc`, plus optional live
 * follow via `ctx.sessions.binding(sessionId)`.
 * Every `open()` opens the session anew before requesting the view so retries and stale reloads
 * pick up newly created or rewritten logs; `refresh(current)` skips `trace/view` when `session/open`
 * returns the unchanged `traceId` and otherwise requests an incremental delta (`sinceTraceId`).
 */
export function createEstelaSource(
  rpc: ClientRpc,
  sessionId: string,
  sessions?: ClientSessions,
  followOptions?: SessionFollowerOptions,
): WorkspaceSource {
  const follower = createSessionFollower(sessions, sessionId, followOptions)

  async function fetchView<T>(
    sinceTraceId: string | undefined,
    decode: (payload: unknown) => Promise<T>,
  ): Promise<T | undefined> {
    const startedAt = Date.now()
    for (let attempt = 0; ; attempt += 1) {
      const openedRes = await rpc.call(CHANNEL, 'session/open', { sessionId })
      if (!openedRes.ok) {
        if (openedRes.error.code === 'estela/no-log') {
          follower?.noteRefresh(Date.now() - startedAt, false)
        }
        throw mapChannelFailure(openedRes.error)
      }
      const traceId = openedRes.value.traceId
      if (sinceTraceId !== undefined && traceId === sinceTraceId) {
        follower?.noteRefresh(Date.now() - startedAt, false)
        return undefined
      }
      const view = await rpc.call(CHANNEL, 'trace/view', {
        traceId,
        ...(sinceTraceId === undefined ? {} : { sinceTraceId }),
      })
      if (view.ok) {
        const decoded = await decode(view.value)
        follower?.noteRefresh(Date.now() - startedAt, true)
        return decoded
      }
      if (view.error.code === 'estela/stale' && attempt < MAX_OPEN_STALE_RETRIES) {
        continue
      }
      throw mapChannelFailure(view.error)
    }
  }

  return {
    async open() {
      return (await fetchView(undefined, decodeTraceView))!
    },

    refresh(current) {
      return fetchView(current.traceId, decodeTraceViewOrDelta)
    },

    async event(traceId, id) {
      return await decodeEventDetail(unwrapResult(await rpc.call(CHANNEL, 'trace/event', { traceId, id })))
    },

    ...(follower ? { subscribe: (onUpdate: () => void) => follower.subscribe(onUpdate) } : {}),
  }
}
