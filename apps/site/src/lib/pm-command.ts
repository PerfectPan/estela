export const PACKAGE_MANAGERS = ["npm", "pnpm", "yarn", "bun"] as const;
export type PackageManager = (typeof PACKAGE_MANAGERS)[number];

export const GLOBAL_PACKAGE_MANAGERS = ["npm", "pnpm", "bun"] as const;
type GlobalPackageManager = (typeof GLOBAL_PACKAGE_MANAGERS)[number];

export const PM_STORAGE_KEY = "estela-pm";

export function isPackageManager(value: unknown): value is PackageManager {
  return value === "npm" || value === "pnpm" || value === "yarn" || value === "bun";
}

const NPX_RUNNER: Record<PackageManager, string> = {
  npm: "npx ",
  pnpm: "pnpm dlx ",
  yarn: "yarn dlx ",
  bun: "bunx "
};

const GLOBAL_INSTALL: Record<GlobalPackageManager, string> = {
  npm: "npm install -g ",
  pnpm: "pnpm add -g ",
  bun: "bun add -g "
};

export function rewritePmCommand(command: string, pm: PackageManager): string {
  if (pm === "npm") {
    return command;
  }
  if (command.startsWith("npx ")) {
    return `${NPX_RUNNER[pm]}${command.slice(4)}`;
  }
  if (command.startsWith("npm install -g ")) {
    return pm === "yarn" ? command : `${GLOBAL_INSTALL[pm]}${command.slice(15)}`;
  }
  return command;
}

export function rewritePmBlock(code: string, pm: PackageManager): string {
  return code
    .split("\n")
    .map((line) => rewritePmCommand(line, pm))
    .join("\n");
}
