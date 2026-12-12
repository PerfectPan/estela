import type { ReportTrace } from '@rivus/estela-core'
import { Match, Switch } from 'solid-js'
import { SessionBrowser } from '@/browser/session-browser.tsx'
import { AppShell } from '@/shell/app-shell.tsx'
import { useRouter } from '@/shell/router.ts'
import { Workspace } from '@/workspace/workspace.tsx'

/** Hash routes: `#/` is the session browser, `#/s/<traceId>` the workspace. A report shows only its one session. */
export function App(props: { report?: ReportTrace }) {
  const { route, openSession } = useRouter()
  const workspace = () => {
    const current = route()
    return current.name === 'workspace' ? current : undefined
  }
  return (
    <Switch>
      <Match when={props.report}>{report => <Workspace traceId="" report={report()} />}</Match>
      <Match when={workspace()} keyed>
        {current => <AppShell traceId={current.traceId} hit={current.hit} />}
      </Match>
      <Match when={route().name === 'browser'}>
        <SessionBrowser onOpen={openSession} />
      </Match>
    </Switch>
  )
}
