#!/usr/bin/env node
// Checks that the pins which follow vite-plus stay aligned with the installed vite-plus: the
// pnpm-workspace.yaml catalog's `vite` entry (the vite-plus-core alias every `vite` in the graph
// resolves to through the root override) must equal the `vite` dependency of the installed
// vite-plus, and the catalog's `vite-plus` entry must equal the installed version. A vite-plus
// upgrade that leaves one of them behind breaks installs and strict peer checks; a vite-plus
// upgrade moves both in the same PR (see CONTRIBUTING.md#pull-request-gates). `apps/web`'s
// `rolldown` devDependency is checked at build time by scripts/third-party-notices.mjs instead,
// and no test file pins vitest (tests import from `vite-plus/test`).
//
// Usage: node scripts/check-toolchain.mjs
// The sibling check-toolchain.test.mjs runs this script as the real alignment assertion.
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

/**
 * Returns one message per pnpm-workspace.yaml catalog entry that disagrees with the installed
 * vite-plus manifest (`vitePlus`), saying what the entry is, what the installed vite-plus needs,
 * and how to realign it. `catalog` is the workspace catalog as `pnpm config get catalog --json`
 * reports it.
 */
export function toolchainMismatches(catalog, vitePlus) {
  const mismatches = []
  const required = vitePlus.dependencies?.vite ?? '(none)'
  const actual = catalog.vite ?? '(missing)'
  if (actual !== required) {
    mismatches.push(
      `pnpm-workspace.yaml catalog entry vite is "${actual}", but the installed vite-plus ${vitePlus.version} depends on "${required}"; set the catalog entry to "${required}" and run pnpm install`,
    )
  }
  const declared = catalog['vite-plus'] ?? '(missing)'
  if (declared !== vitePlus.version) {
    mismatches.push(
      `pnpm-workspace.yaml catalog entry vite-plus is "${declared}", but the installed vite-plus is ${vitePlus.version}; set the catalog entry to "${vitePlus.version}" and run pnpm install`,
    )
  }
  return mismatches
}

function main() {
  const catalog = JSON.parse(
    execFileSync('pnpm', ['config', 'get', 'catalog', '--json'], { cwd: ROOT, encoding: 'utf8' }),
  )
  // Root `scripts/` has no node_modules of its own; resolve `vite-plus` through `apps/cli` like the other root scripts.
  const vitePlus = JSON.parse(
    readFileSync(createRequire(join(ROOT, 'apps/cli/package.json')).resolve('vite-plus/package.json'), 'utf8'),
  )
  const mismatches = toolchainMismatches(catalog, vitePlus)

  if (mismatches.length > 0) {
    for (const message of mismatches) {
      console.error(`toolchain: ${message}`)
    }
    return 1
  }

  console.log(`toolchain: the catalog's vite and vite-plus entries match the installed vite-plus ${vitePlus.version}`)
  return 0
}

function canonicalPath(path) {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

if (process.argv[1] && canonicalPath(process.argv[1]) === canonicalPath(fileURLToPath(import.meta.url))) {
  process.exit(main())
}
