import type { ReportTrace } from '@rivus/estela-core'
import type { SessionContentHit } from '@rivus/estela-rpc'
import type { JSX } from 'solid-js'
import type { LoadClient } from './model/load-session.ts'
import { Match, Show, Switch, onCleanup, onMount } from 'solid-js'
import { locale } from '@/i18n/locale.ts'
import { cx } from '@/lib/cva'
import { escapeBidi } from '@/lib/preview.ts'
import { ConnectionLost } from '@/shell/connection-lost.tsx'
import { TopBar } from '@/shell/top-bar.tsx'
import { LoadingPanel } from './load-screen.tsx'
import { ErrorPanel } from './error-panel.tsx'
import { createSessionLoad, reportSession } from './model/load-session.ts'
import { ReportBanner } from './report-banner.tsx'
import { SessionView } from './session-view.tsx'

type WorkspaceProps = (
  | { report: ReportTrace; connect?: undefined }
  | { report?: undefined; connect: () => Promise<LoadClient> }
) & {
  traceId: string
  hit?: SessionContentHit
  /** Reactive connection-lost state for a live host; omitted when the host has none. */
  lost?: () => boolean
  /** Element drawn in the top bar once the session is ready (for example "Export report"); omitted when absent. */
  export?: JSX.Element
  /** Embedded inside a shadow root: no `#/` links, switches, or `location.reload()`. */
  embedded?: boolean
  /** Optional controls drawn on the right of the embedded header once the session is ready. */
  embeddedActions?: (traceId: () => string) => JSX.Element
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

/**
 * `#/s/<traceId>`: load with progress, then header, timeline, ledger, and inspector.
 * With a `report`, the same view over the baked session: no load, no export, no server calls.
 */
export function Workspace(props: WorkspaceProps) {
  const report = props.report
  let root: HTMLDivElement | undefined
  const focusLedger = () => root?.querySelector<HTMLElement>('[data-testid="ledger"]')?.focus()

  // Why: the page can listen from anywhere, but a slash in a host page or another workspace is theirs.
  onMount(() => {
    const workspace = root
    if (!workspace) {
      return
    }
    const owner = workspace.ownerDocument
    const findTarget = props.embedded ? workspace : owner
    const available = (event: KeyboardEvent) => {
      const target = event.composedPath()[0] ?? event.target
      return (
        workspace.isConnected
        && !workspace.closest('[hidden]')
        && !event.defaultPrevented
        && !event.isComposing
        && !isEditableTarget(target)
        && !(target instanceof Element && target.closest('[role=dialog]'))
      )
    }
    const find = (event: Event) => {
      if (
        !(event instanceof KeyboardEvent)
        || event.key !== '/'
        || event.ctrlKey
        || event.metaKey
        || event.altKey
        || !available(event)
      ) {
        return
      }
      const trigger = workspace.querySelector<HTMLButtonElement>('[data-testid="find-in-session"]')
      if (trigger) {
        event.preventDefault()
        event.stopPropagation()
        trigger.click()
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'k') {
        return
      }
      const scope = workspace.getRootNode()
      const active = scope instanceof ShadowRoot ? scope.activeElement : owner.activeElement
      if (!available(event) || (props.embedded && !workspace.contains(active))) {
        return
      }
      const ledger = workspace.querySelector<HTMLElement>('[data-testid="ledger"]')
      if (!ledger) {
        return
      }
      event.preventDefault()
      ledger.focus()
    }
    findTarget.addEventListener('keydown', find)
    owner.addEventListener('keydown', onKeyDown)
    onCleanup(() => {
      findTarget.removeEventListener('keydown', find)
      owner.removeEventListener('keydown', onKeyDown)
    })
  })

  const baked = report ? ({ status: 'ready', session: reportSession(report) } as const) : undefined
  const load = baked
    ? { state: () => baked, retry: () => {}, follow: undefined }
    : createSessionLoad(props.traceId, props.connect!, { failOnEventError: props.embedded })
  const ready = () => {
    const state = load.state()
    return state.status === 'ready' ? state.session : undefined
  }
  const loading = () => {
    const state = load.state()
    return state.status === 'loading' ? state : undefined
  }
  const failure = () => {
    const state = load.state()
    return state.status === 'error' ? state.failure : undefined
  }
  const crumbs = () => {
    const session = ready()?.trace.session
    const project = session?.cwd?.split('/').filter(Boolean).pop()
    return [project, session?.title].filter((part): part is string => Boolean(part)).map(escapeBidi)
  }
  return (
    <div
      ref={element => {
        root = element
      }}
      lang={locale()}
      class={cx(
        'flex h-full min-h-0 flex-col bg-background text-foreground',
        props.embedded && 'border-b border-border',
      )}
    >
      <Show when={!props.embedded}>
        <TopBar
          crumbs={crumbs()}
          report={report !== undefined}
          actions={ready() && !report ? props.export : undefined}
          onJump={focusLedger}
        />
      </Show>
      <Switch>
        <Match when={loading()}>
          {progress => <LoadingPanel bytesRead={progress().bytesRead} totalBytes={progress().totalBytes} />}
        </Match>
        <Match when={failure()}>
          {current => <ErrorPanel failure={current()} onRetry={load.retry} embedded={props.embedded} />}
        </Match>
        <Match when={ready()}>
          {session => (
            <>
              {/* A loaded view stays readable after a drop; `get-event` would fail, so say so. */}
              <Show when={!report && props.lost?.()}>
                <ConnectionLost compact />
              </Show>
              <Show when={report}>{current => <ReportBanner report={current()} />}</Show>
              <SessionView
                session={session}
                hit={props.hit}
                report={report !== undefined}
                follow={load.follow}
                embedded={props.embedded}
                headerActions={props.embeddedActions?.(() => session().traceId)}
                onJump={focusLedger}
              />
            </>
          )}
        </Match>
      </Switch>
    </div>
  )
}
