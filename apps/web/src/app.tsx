import type { ReportTrace } from '@rivus/estela-core'
import { Match, Switch } from 'solid-js'
import { SessionBrowser } from '@/browser/session-browser.tsx'
import { Comparison } from '@/comparison/screen.tsx'
import { AppShell } from '@/shell/app-shell.tsx'
import { useRouter } from '@/shell/router.ts'
import { Workspace } from '@/workspace/workspace.tsx'
import './comparison/styles.css'

/** A static report ignores navigation entirely, including a pasted comparison link. */
export function App(props: { report?: ReportTrace }) {
  if (props.report) {
    return <Workspace traceId="" report={props.report} />
  }
  const { route, openSession } = useRouter()
  const workspace = () => {
    const current = route()
    return current.name === 'workspace' ? current : undefined
  }
  const comparison = () => {
    const current = route()
    return current.name === 'compare' ? current.ids : undefined
  }
  const browser = () => {
    const current = route()
    return current.name === 'browser' ? current : undefined
  }
  return (
    <Switch>
      <Match when={workspace()} keyed>
        {current => <AppShell traceId={current.traceId} hit={current.hit} />}
      </Match>
      <Match when={comparison()}>{ids => <Comparison ids={ids()} />}</Match>
      <Match when={browser()}>{current => <SessionBrowser onOpen={openSession} problem={current().problem} />}</Match>
    </Switch>
  )
}
