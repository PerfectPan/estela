import type { ReportTrace } from '@rivus/estela-core'
import type { Trace } from '@rivus/estela-schema'
import type { SessionTarget } from '@rivus/agent-kit/transcript'
import { checkReportOutDir, reportOf, sessionTargetLabel } from '@rivus/estela-server'
import { createEstelaServer } from '../../server.ts'
import { CliError } from '../failure.ts'
import { sayBuild, sayStoreWarning } from '../ui/terminal.ts'

export interface BuildInput {
  target: SessionTarget
  outDir: string
}

/** One session as a report directory. A report is always redacted, whatever ESTELA_REDACT says. */
export async function runBuild(input: BuildInput, packageVersion: string): Promise<void> {
  const label = sessionTargetLabel(input.target)
  const server = createEstelaServer({ catalog: undefined, launch: input.target, redacts: true, log: sayStoreWarning })
  let trace: Trace | undefined
  let report: ReportTrace | undefined
  try {
    try {
      await checkReportOutDir(input.outDir)
    } catch (cause) {
      throw new CliError({ kind: 'output', action: 'build', cause })
    }
    await sayBuild(packageVersion, {
      load: async () => {
        // One load per build: the store gets this trace, so nothing reads the file again.
        trace = (await server.openLaunch())!.trace
        return `${trace.events.length} events`
      },
      redact: async () => {
        // One load per build: the view and the originals come from the trace already loaded.
        const loaded = trace!
        const read = async (ids: readonly string[]) => server.store.fromLoaded(loaded, ids)
        // The report's view keeps the store's string cap and reports a view over budget where the store does.
        report = await reportOf({ trace: loaded, read, ...server.store.viewLimits() })
        const included = report.truncated ? `; original records for the first ${report.events.length}` : ''
        return `redacted ${report.total} events${included}`
      },
      write: async () => {
        try {
          await server.writeReport(input.outDir, report!)
        } catch (cause) {
          throw new CliError({ kind: 'output', action: 'build', cause })
        }
        return input.outDir
      },
    })
  } catch (cause) {
    if (cause instanceof CliError) {
      throw cause
    }
    throw new CliError({ kind: 'session', action: 'build', label, cause })
  } finally {
    server.close()
  }
}
