import { mountHost } from "./mount.ts";
import type { HostContext } from "./rpc.ts";
import { startWorkerIfRequested } from "./worker/runtime.ts";

startWorkerIfRequested();

export const name = "@rivus/dsh-estela";
export const inject = ["connection", "webServer", "sessionPersistence"] as const;

export function apply(ctx: HostContext): void {
  mountHost(ctx, { workerEntry: import.meta.url });
}
