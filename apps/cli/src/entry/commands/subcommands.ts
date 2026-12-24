import type { SessionTarget } from "@rivus/agent-kit/transcript";
import type { EventDetail, ReportTrace } from "@rivus/estela-core";
import type { Trace } from "@rivus/estela-kernel";
import { createNodePlatform } from "@rivus/agent-kit/node";
import { checkReportOutDir, loadSession, reportOf, sessionTargetLabel, writeReport } from "@rivus/estela-server";
import { ExportPathError, writeExport, type ExportFormat } from "../../export/write-export.ts";
import { createEstelaServer, webDistDir } from "../../server.ts";
import { closeOnSignal } from "../close-on-signal.ts";
import { CliError } from "../failure.ts";
import * as ui from "../ui/terminal.ts";

export async function runBuild(
  input: { target: SessionTarget; outDir: string },
  packageVersion: string
): Promise<void> {
  const label = sessionTargetLabel(input.target);
  let trace: Trace | undefined;
  let report: ReportTrace | undefined;
  const outErr = (cause: unknown): never => {
    throw new CliError({ kind: "output", action: "build", cause });
  };
  try {
    await checkReportOutDir(input.outDir).catch(outErr);
    await ui.sayBuild(packageVersion, {
      load: async () => {
        trace = await loadSession(input.target, { platform: createNodePlatform() });
        return `${trace.events.length} events`;
      },
      redact: async () => {
        const byId = new Map(trace!.events.map((e) => [e.id, e]));
        const read = async (ids: readonly string[]): Promise<EventDetail[]> =>
          ids.map((id) => {
            const event = byId.get(id);
            if (!event) {
              throw new Error(`no event ${id}`);
            }
            return { ...event, originalStatus: "available", original: event.original };
          });
        report = await reportOf({ trace: trace!, read, log: ui.sayStoreWarning });
        return `redacted ${report.total} events${report.truncated ? `; original records for the first ${report.events.length}` : ""}`;
      },
      write: async () => {
        await writeReport(webDistDir(), input.outDir, report!).catch(outErr);
        return input.outDir;
      }
    });
  } catch (cause) {
    if (cause instanceof CliError) {
      throw cause;
    }
    throw new CliError({ kind: "session", action: "build", label, cause });
  }
}

export async function runExport(input: {
  target: SessionTarget;
  format: ExportFormat;
  out: string | undefined;
  redacts: boolean;
}): Promise<void> {
  try {
    const trace = await loadSession(input.target, { platform: createNodePlatform() });
    ui.sayWrote(await writeExport(trace, input.format, input.out, input.redacts));
  } catch (cause) {
    if (cause instanceof ExportPathError) {
      throw new CliError({ kind: "output", action: "export", cause });
    }
    throw new CliError({ kind: "session", action: "export", label: sessionTargetLabel(input.target), cause });
  }
}

export async function runMcp(
  input: { mode: "session"; target: SessionTarget } | { mode: "catalog"; index: boolean }
): Promise<void> {
  const server = createEstelaServer({
    catalog: input.mode === "catalog" ? { index: input.index } : undefined,
    launch: input.mode === "session" ? input.target : undefined,
    redacts: true,
    log: ui.sayStoreWarning
  });
  if (input.mode === "session") {
    try {
      await server.openLaunch();
    } catch (cause) {
      throw new CliError({ kind: "session", action: "load", label: sessionTargetLabel(input.target), cause });
    }
  }
  const { catalog } = server;
  if (catalog) {
    if (catalog.indexUnavailable) {
      ui.sayStoreWarning(`session index unavailable: ${catalog.indexUnavailable}; running without it`);
    }
    try {
      await catalog.start();
    } catch (cause) {
      throw new CliError({ kind: "index", cause });
    }
    ui.sayUnreadableRoots(catalog, (root) =>
      ui.sayStoreWarning(`session folder unreadable: ${ui.unreadableRootLine(root)}`)
    );
  }
  closeOnSignal(() => server.close());
  const { createMcpServer } = await import("devframe/adapters/mcp");
  await createMcpServer(server.definition, {
    transport: "stdio",
    exposeSharedState: false,
    onReady: ({ transport }) => ui.sayMcpReady(server.definition.id, transport)
  });
}
