import { execFile } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const packageRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

export default async function setup(): Promise<void> {
  try {
    await execFileAsync("pnpm", ["--filter", "@rivus/dim-estela", "run", "build"], {
      cwd: packageRoot,
      env: { ...process.env, NODE_ENV: "production" },
      maxBuffer: 10 * 1024 * 1024
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`dim-plugin build failed before tests:\n${detail}`, { cause: error });
  }
}
