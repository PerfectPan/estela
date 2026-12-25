import { expect } from "vite-plus/test";
import * as z from "zod/mini";
import { waitFor, type Server } from "./cli-process.ts";

const [str, opt, unk] = [z.string(), z.optional, z.unknown()];
export const reply = z.object({ id: z.number(), result: opt(unk), error: opt(unk) });
const inputSchema = z.object({ type: z.literal("object"), properties: z.record(str, unk) });
export const toolList = z.object({ tools: z.array(z.object({ name: str, description: str, inputSchema })) });
const sessionRow = z.object({ traceId: str, agent: str, title: opt(str), error: opt(unk) });
export const sessions = z.object({ sessions: z.array(sessionRow), total: z.number() });
export const callResult = z.object({
  isError: opt(z.boolean()),
  content: z.array(z.object({ type: z.literal("text"), text: str }))
});
const idField = opt(z.union([str, z.number()]));
const rpcMsg = z.object({
  jsonrpc: z.literal("2.0"),
  method: opt(str),
  id: idField,
  result: opt(unk),
  error: opt(unk)
});

export function expectCleanOutput(lines: readonly string[], stderr: string): void {
  for (const line of lines) {
    const ok = (() => {
      try {
        const p = z.safeParse(rpcMsg, JSON.parse(line));
        return (
          p.success &&
          (p.data.method !== undefined ||
            (p.data.id !== undefined && (p.data.result !== undefined || p.data.error !== undefined)))
        );
      } catch {
        return false;
      }
    })();
    expect(ok, line).toBe(true);
  }
  expect(stderr).not.toContain("\u001B");
}

export function mcpClient(server: Server) {
  let next = 0;
  const lines = () =>
    server
      .output()
      .stdout.split("\n")
      .filter((t) => t.trim().length > 0);
  const request = async (method: string, params: unknown): Promise<unknown> => {
    const id = ++next;
    server.send(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    const mine = (line: string) => line.includes(`"id":${id},`) || line.endsWith(`"id":${id}}`);
    await waitFor(`mcp reply ${id}`, () => lines().some(mine));
    const msg = z.parse(reply, JSON.parse(lines().find(mine)!));
    expect(msg.error).toBeUndefined();
    return msg.result;
  };
  return {
    lines,
    async initialize() {
      const clientInfo = { name: "estela-smoke", version: "0.0.0" };
      const init = await request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo });
      server.send('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
      return init;
    },
    tools: async () => z.parse(toolList, await request("tools/list", {})).tools,
    async call(name: string, args: unknown): Promise<{ isError: boolean; text: string }> {
      const res = z.parse(callResult, await request("tools/call", { name, arguments: args }));
      return { isError: res.isError === true, text: res.content[0]!.text };
    }
  };
}
