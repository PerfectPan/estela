import type { SessionContentHit } from '@rivus/estela-rpc'
import { Show } from 'solid-js'
import { CompareButton } from '@/comparison/compare-button.tsx'
import { connectionLost } from '@/shell/connection.ts'
import { ExportReport } from '@/shell/export-report.tsx'
import { connectSession } from '@/shell/load-client.ts'
import { isCatalogId } from '@/shell/router.ts'
import { Workspace } from '@/workspace/workspace.tsx'

/** Standalone actions stay outside the shared workspace and its embedded hosts. */
export function AppShell(props: { traceId: string; hit?: SessionContentHit }) {
  return (
    <Workspace
      traceId={props.traceId}
      hit={props.hit}
      connect={() => connectSession('live')}
      lost={connectionLost}
      export={
        <>
          <Show when={isCatalogId(props.traceId)}>
            <CompareButton traceId={props.traceId} />
          </Show>
          <ExportReport traceId={props.traceId} />
        </>
      }
    />
  )
}
