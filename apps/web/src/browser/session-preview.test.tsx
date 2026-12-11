// @vitest-environment happy-dom
import type { SessionListRow } from '@rivus/estela-rpc'
import { describe, expect, it } from 'vite-plus/test'
import { en } from '@/i18n/dictionary.en.ts'
import { useMount } from '../../test/support/mount.ts'
import { SessionPreview } from './session-preview.tsx'

const { mount, unmount } = useMount()

const row = (partial: Partial<SessionListRow>): SessionListRow => ({
  traceId: 't1',
  agent: 'claude-code',
  lastActiveAt: 1_000,
  sizeBytes: 10,
  pending: false,
  ...partial,
})

const agents = [{ id: 'claude-code', displayName: 'Claude Code', count: 1 }]

describe('SessionPreview', () => {
  it('shows the output speed (beta) metric, with its basis on hover, only for a row whose summary carries one', () => {
    const rated = mount(() => (
      <SessionPreview row={row({ requests: 2, tokensPerSecond: 42.5 })} agents={agents} now={2_000} onOpen={() => {}} />
    ))
    const speed = rated.querySelector('[data-testid="list-speed"]')
    expect(speed?.textContent).toBe(`42.5 tok/s${en.speed.label}`)
    expect(speed?.getAttribute('title')).toBe(en.speed.basis)
    expect(rated.querySelectorAll('[data-testid="list-cost"]')).toHaveLength(1)
    unmount()

    const unrated = mount(() => (
      <SessionPreview row={row({ requests: 2 })} agents={agents} now={2_000} onOpen={() => {}} />
    ))
    expect(unrated.querySelector('[data-testid="list-speed"]')).toBeNull()
    expect(unrated.textContent).not.toContain('tok/s')
    expect(unrated.textContent).not.toContain(en.speed.label)
  })

  it('hides the output speed metric when a wire row carries a non-finite, negative, or nullish rate', () => {
    for (const bad of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN, -1, JSON.parse('null')]) {
      const view = mount(() => (
        <SessionPreview
          row={row({ requests: 2, tokensPerSecond: bad })}
          agents={agents}
          now={2_000}
          onOpen={() => {}}
        />
      ))
      expect(view.querySelector('[data-testid="list-speed"]')).toBeNull()
      expect(view.textContent).not.toContain('tok/s')
      unmount()
    }
  })

  it('shows 0 tok/s when a row carries a zero output rate', () => {
    const view = mount(() => (
      <SessionPreview row={row({ requests: 2, tokensPerSecond: 0 })} agents={agents} now={2_000} onOpen={() => {}} />
    ))
    const speed = view.querySelector('[data-testid="list-speed"]')
    expect(speed?.textContent).toBe(`0 tok/s${en.speed.label}`)
    expect(speed?.getAttribute('title')).toBe(en.speed.basis)
  })
})
