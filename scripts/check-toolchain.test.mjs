import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { toolchainMismatches } from './check-toolchain.mjs'

const SCRIPT = fileURLToPath(new URL('./check-toolchain.mjs', import.meta.url))

describe('check-toolchain.mjs', () => {
  it('reports no mismatches when the catalog matches the installed vite-plus', () => {
    assert.deepEqual(
      toolchainMismatches(
        { vite: 'npm:@voidzero-dev/vite-plus-core@8.3.8000', 'vite-plus': '1.7.0' },
        { version: '1.7.0', dependencies: { vite: 'npm:@voidzero-dev/vite-plus-core@8.3.8000', vitest: '5.1.0' } },
      ),
      [],
    )
  })

  it('reports a vite alias left behind by a vite-plus upgrade', () => {
    assert.deepEqual(
      toolchainMismatches(
        { vite: 'npm:@voidzero-dev/vite-plus-core@8.2.0', 'vite-plus': '1.7.0' },
        { version: '1.7.0', dependencies: { vite: 'npm:@voidzero-dev/vite-plus-core@8.3.8000' } },
      ),
      [
        'pnpm-workspace.yaml catalog entry vite is "npm:@voidzero-dev/vite-plus-core@8.2.0", but the installed vite-plus 1.7.0 depends on "npm:@voidzero-dev/vite-plus-core@8.3.8000"; set the catalog entry to "npm:@voidzero-dev/vite-plus-core@8.3.8000" and run pnpm install',
      ],
    )
  })

  it('reports a vite-plus catalog entry left behind by a vite-plus upgrade', () => {
    assert.deepEqual(
      toolchainMismatches(
        { vite: 'npm:@voidzero-dev/vite-plus-core@8.3.8000', 'vite-plus': '1.7.0' },
        { version: '1.8.0', dependencies: { vite: 'npm:@voidzero-dev/vite-plus-core@8.3.8000' } },
      ),
      [
        'pnpm-workspace.yaml catalog entry vite-plus is "1.7.0", but the installed vite-plus is 1.8.0; set the catalog entry to "1.8.0" and run pnpm install',
      ],
    )
  })

  it('names the entry and the required value when a pin is missing and the dependency is absent', () => {
    assert.deepEqual(toolchainMismatches({}, { version: '1.7.0', dependencies: {} }), [
      'pnpm-workspace.yaml catalog entry vite is "(missing)", but the installed vite-plus 1.7.0 depends on "(none)"; set the catalog entry to "(none)" and run pnpm install',
      'pnpm-workspace.yaml catalog entry vite-plus is "(missing)", but the installed vite-plus is 1.7.0; set the catalog entry to "1.7.0" and run pnpm install',
    ])
  })

  it('keeps the real catalog aligned with the installed vite-plus', () => {
    const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /match the installed vite-plus/)
    assert.equal(result.stderr, '')
  })
})
