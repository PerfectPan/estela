import { applyTraceAppend, TRACE_FOLLOW_CHANNEL, type TraceFollowEvent, type TraceViewResult } from '@rivus/estela-core'
import { createSignal } from 'solid-js'
import { messageOf } from '@/lib/event-text.ts'
import { isCancelled, isLost, NoLogError, type FollowControl, type SessionDriver } from './load-session.ts'

export const canFollow = (driver: SessionDriver): boolean => driver.follow.kind !== 'none'

interface FollowHost {
  traceId: string
  isAlive: (attempt: number) => boolean
  onView: (driver: SessionDriver, attempt: number, view: TraceViewResult, isReset: boolean) => void
  onFatal: (error: unknown) => void
}

export function createSessionFollow(host: FollowHost) {
  const [supported, setSupported] = createSignal(false)
  const [following, setFollowingSignal] = createSignal(true)
  const [error, setError] = createSignal<string | undefined>(undefined)

  let stopActive: (() => void) | undefined
  let gen = 0
  let liveDriver: SessionDriver | undefined
  let activeAttempt = 0
  let currentView: TraceViewResult | undefined
  let currentRev = 0
  let pullInFlight = false
  let pendingPull: { driver: SessionDriver; attempt: number; gen: number; rev: number } | undefined
  const readPending = () => pendingPull

  function clearActive(): void {
    const cancel = stopActive
    stopActive = undefined
    try {
      cancel?.()
    } catch {
      // Host disposers must never throw into workspace cleanup.
    }
  }

  function stop(): void {
    gen += 1
    clearActive()
    pendingPull = undefined
    setError(undefined)
  }

  function reset(driver?: SessionDriver, attempt = 0): void {
    stop()
    ;[liveDriver, activeAttempt, currentView, currentRev] = [driver, attempt, undefined, 0]
    if (driver) {
      setSupported(canFollow(driver))
    }
  }

  function commit(
    driver: SessionDriver,
    attempt: number,
    view: TraceViewResult,
    isReset: boolean,
    fallbackRev = 0,
  ): void {
    currentView = view
    currentRev = Math.max(currentRev, view.revision ?? fallbackRev)
    setError(undefined)
    host.onView(driver, attempt, view, isReset)
  }

  const isActive = (attempt: number, myGen: number) => myGen === gen && host.isAlive(attempt) && following()

  function recordError(driver: SessionDriver, attempt: number, myGen: number, caught: unknown): void {
    if (isActive(attempt, myGen) && !isCancelled(caught) && !isLost(driver.status)) {
      setError(messageOf(caught))
    }
  }

  async function pullView(driver: SessionDriver, attempt: number, myGen: number, rev: number): Promise<void> {
    if (pullInFlight) {
      const same = pendingPull?.gen === myGen && pendingPull.attempt === attempt
      pendingPull = { driver, attempt, gen: myGen, rev: same ? Math.max(pendingPull!.rev, rev) : rev }
      return
    }
    pullInFlight = true
    let cur = { driver, attempt, gen: myGen, rev }
    try {
      while (true) {
        pendingPull = undefined
        const base = currentView
        if (!base || !isActive(cur.attempt, cur.gen) || cur.driver.follow.kind === 'none') {
          return
        }
        try {
          const f = cur.driver.follow
          const res = f.kind === 'notify' ? await f.refresh(base) : await f.view(base.traceId || host.traceId)
          if (isActive(cur.attempt, cur.gen)) {
            if (res === undefined) {
              currentRev = Math.max(currentRev, cur.rev)
              setError(undefined)
            } else {
              commit(
                cur.driver,
                cur.attempt,
                res.kind === 'append' ? applyTraceAppend(base, res) : res,
                res.kind !== 'append',
                cur.rev,
              )
            }
          }
        } catch (caught) {
          recordError(cur.driver, cur.attempt, cur.gen, caught)
        }
        const next = readPending()
        if (
          !next
          || !isActive(next.attempt, next.gen)
          || (next.driver.follow.kind === 'stream' && next.gen === cur.gen && next.rev <= currentRev)
        ) {
          pendingPull = undefined
          break
        }
        cur = next
      }
    } finally {
      pullInFlight = false
    }
  }

  async function listen(
    driver: SessionDriver,
    alive: () => boolean,
    targetId: string,
    onNotify: () => void,
    onStream: (event: TraceFollowEvent) => void,
    onStarted?: (rev: number) => void,
  ): Promise<void> {
    const f = driver.follow
    if (f.kind === 'notify') {
      stopActive = f.subscribe(() => {
        if (alive()) {
          onNotify()
        }
      })
      onStarted?.(0)
      return
    }
    if (f.kind !== 'stream') {
      return
    }
    const started = await f.start(targetId)
    if (!alive()) {
      return
    }
    const stream = f.subscribe(TRACE_FOLLOW_CHANNEL, started.followId)
    stopActive = () => stream.cancel()
    onStarted?.(started.revision)
    for await (const event of stream) {
      if (!alive()) {
        break
      }
      onStream(event)
    }
  }

  async function start(driver: SessionDriver, attempt: number, catchUp: boolean): Promise<void> {
    if (!canFollow(driver)) {
      return
    }
    const myGen = ++gen
    clearActive()
    pendingPull = undefined
    let seq = currentRev
    const pull = (rev: number) => void pullView(driver, attempt, myGen, rev)
    try {
      await listen(
        driver,
        () => isActive(attempt, myGen),
        currentView?.traceId || host.traceId,
        () => pull(++seq),
        event => {
          if (event.kind === 'error') {
            setError(event.reason)
            return
          }
          setError(undefined)
          if (event.kind === 'append' && !pullInFlight && currentView && event.delta.baseRevision === currentRev) {
            commit(driver, attempt, applyTraceAppend(currentView, event.delta), false, event.revision)
          } else if (event.revision > currentRev) {
            pull(event.revision)
          }
        },
        rev => {
          if (driver.follow.kind === 'notify' ? catchUp : rev > currentRev) {
            pull(driver.follow.kind === 'notify' ? ++seq : rev)
          }
        },
      )
    } catch (caught) {
      recordError(driver, attempt, myGen, caught)
    }
  }

  function attachReady(driver: SessionDriver, attempt: number, view: TraceViewResult): void {
    ;[liveDriver, activeAttempt, currentView, currentRev] = [driver, attempt, view, view.revision ?? 0]
    setSupported(canFollow(driver))
    setError(undefined)
    if (canFollow(driver) && following()) {
      void start(driver, attempt, driver.follow.kind === 'notify')
    }
  }

  async function watchNoLog(driver: SessionDriver, attempt: number): Promise<void> {
    if (!canFollow(driver) || !following()) {
      return
    }
    ;[liveDriver, activeAttempt] = [driver, attempt]
    setSupported(true)
    const myGen = ++gen
    clearActive()
    const alive = () => myGen === gen && host.isAlive(attempt)
    const probeState = { active: false, again: false }
    const needsRetry = (): boolean => probeState.again
    const probe = async (): Promise<void> => {
      if (probeState.active) {
        probeState.again = true
        return
      }
      probeState.active = true
      try {
        do {
          probeState.again = false
          try {
            const f = driver.follow
            const view = await (f.kind === 'notify'
              ? f.open()
              : f.kind === 'stream'
                ? f.view(host.traceId)
                : Promise.reject(new NoLogError()))
            if (!alive()) {
              return
            }
            clearActive()
            commit(driver, attempt, view, true, view.revision ?? 0)
            if (following()) {
              void start(driver, attempt, f.kind === 'notify')
            }
            return
          } catch (caught) {
            if (!alive() || isCancelled(caught)) {
              return
            }
            if (!(caught instanceof NoLogError)) {
              host.onFatal(caught)
              return
            }
          }
        } while (needsRetry())
      } finally {
        probeState.active = false
      }
    }
    const trigger = () => void probe()
    try {
      await listen(
        driver,
        alive,
        host.traceId,
        trigger,
        e => {
          if (e.kind === 'append' || e.kind === 'reset') {
            trigger()
          }
        },
        trigger,
      )
    } catch {
      // Stay on the no-log panel; user can retry manually.
    }
  }

  function setFollowing(next: boolean): void {
    if (next === following()) {
      return
    }
    setFollowingSignal(next)
    setError(undefined)
    if (!next) {
      stop()
    } else if (currentView && liveDriver && canFollow(liveDriver) && !isLost(liveDriver.status)) {
      void start(liveDriver, activeAttempt, true)
    }
  }

  const control: FollowControl = { supported, following, error, setFollowing, toggle: () => setFollowing(!following()) }
  return { control, reset, stop, attachReady, watchNoLog }
}
