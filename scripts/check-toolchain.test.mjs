import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { toolchainMismatches } from './check-toolchain.mjs'

const SCRIPT = fileURLToPath(new URL('./check-toolchain.mjs', import.meta.url))

function withWorkspaceFixture(workspaceYaml, vitePlusManifest, run) {
  const dir = mkdtempSync(join(tmpdir(), 'estela-toolchain-'))
  try {
    writeFileSync(join(dir, 'pnpm-workspace.yaml'), workspaceYaml, 'utf8')
    mkdirSync(join(dir, 'apps/cli'), { recursive: true })
    writeFileSync(join(dir, 'apps/cli/package.json'), '{"name":"cli-fixture"}\n', 'utf8')
    if (vitePlusManifest !== undefined) {
      const vpDir = join(dir, 'apps/cli/node_modules/vite-plus')
      mkdirSync(vpDir, { recursive: true })
      writeFileSync(join(vpDir, 'package.json'), JSON.stringify(vitePlusManifest), 'utf8')
    }
    return run(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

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

  it('reports a vite-plus version mismatch without advising a downgrade during upgrades', () => {
    assert.deepEqual(
      toolchainMismatches(
        { vite: 'npm:@voidzero-dev/vite-plus-core@8.3.8000', 'vite-plus': '1.8.0' },
        { version: '1.7.0', dependencies: { vite: 'npm:@voidzero-dev/vite-plus-core@8.3.8000' } },
      ),
      [
        'pnpm-workspace.yaml catalog entry vite-plus is "1.8.0", while the installed vite-plus is 1.7.0; run pnpm install if upgrading, or align the catalog entry and lockfile',
      ],
    )
  })

  it('reports a missing default catalog explicitly', () => {
    assert.deepEqual(toolchainMismatches(null, { version: '1.7.0', dependencies: {} }), [
      'pnpm-workspace.yaml has no default catalog (neither catalog nor catalogs.default); define vite and vite-plus entries in the default catalog',
    ])
  })

  it('reports an upstream layout change instead of advising a placeholder when vite dependency is absent', () => {
    assert.deepEqual(toolchainMismatches({}, { version: '1.7.0', dependencies: {} }), [
      'installed vite-plus 1.7.0 declares no vite dependency; upstream toolchain layout may have changed, so review the pnpm-workspace.yaml vite catalog entry and override',
      'pnpm-workspace.yaml catalog entry vite-plus is "(missing)", while the installed vite-plus is 1.7.0; set the catalog entry to "1.7.0" and run pnpm install',
    ])
  })

  it('accepts catalogs.default in pnpm-workspace.yaml via the CLI', () => {
    withWorkspaceFixture(
      'packages:\n  - apps/*\ncatalogs:\n  default:\n    vite: npm:@voidzero-dev/vite-plus-core@8.3.8000\n    vite-plus: 1.7.0\n',
      { name: 'vite-plus', version: '1.7.0', dependencies: { vite: 'npm:@voidzero-dev/vite-plus-core@8.3.8000' } },
      dir => {
        const result = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' })
        assert.equal(result.status, 0, result.stderr)
        assert.match(result.stdout, /match the installed vite-plus 1\.7\.0/)
        assert.equal(result.stderr, '')
      },
    )
  })

  it('exits 1 with a diagnostic when the default catalog is missing or misaligned via the CLI', () => {
    withWorkspaceFixture(
      'packages:\n  - apps/*\n',
      { name: 'vite-plus', version: '1.7.0', dependencies: { vite: 'npm:@voidzero-dev/vite-plus-core@8.3.8000' } },
      dir => {
        const result = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' })
        assert.equal(result.status, 1)
        assert.match(result.stderr, /no default catalog/)
      },
    )
    withWorkspaceFixture(
      'packages:\n  - apps/*\ncatalog:\n  vite: npm:@voidzero-dev/vite-plus-core@8.2.0\n  vite-plus: 1.7.0\n',
      { name: 'vite-plus', version: '1.7.0', dependencies: { vite: 'npm:@voidzero-dev/vite-plus-core@8.3.8000' } },
      dir => {
        const result = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' })
        assert.equal(result.status, 1)
        assert.match(result.stderr, /catalog entry vite is "npm:@voidzero-dev\/vite-plus-core@8\.2\.0"/)
      },
    )
  })

  it('exits 1 with an install hint when vite-plus is not installed', () => {
    withWorkspaceFixture('packages:\n  - apps/*\ncatalog:\n  vite-plus: 1.7.0\n', undefined, dir => {
      const result = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' })
      assert.equal(result.status, 1)
      assert.match(result.stderr, /vite-plus is not installed; run pnpm install/)
    })
  })

  it('keeps the real catalog aligned with the installed vite-plus', () => {
    const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /match the installed vite-plus/)
    assert.equal(result.stderr, '')
  })
})
