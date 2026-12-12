// @vitest-environment happy-dom
import type { SessionContentHit, SessionListRow } from '@rivus/estela-rpc'
import { batch } from 'solid-js'
import { afterEach, expect, it, vi } from 'vite-plus/test'
import { useMount } from '../../test/support/mount.ts'
import * as preview from './preview-pane.tsx'
import { SessionBrowser } from './session-browser.tsx'

const { mount } = useMount()
const rows: SessionListRow[] = ['a', 'b'].map(traceId => ({
  traceId,
  agent: 'fake',
  lastActiveAt: 42,
  sizeBytes: 10,
  pending: false,
  failedTools: traceId === 'b' ? 1 : 0,
}))
const hits = new Map<string, SessionContentHit>(
  rows.map(({ traceId }) => [
    traceId,
    {
      traceId,
      kind: 'assistant',
      position: 1,
      ts: 42,
      offset: 0,
      length: 12,
      before: traceId === 'a' ? 'first ' : 'second ',
      match: 'reply',
      after: '',
    },
  ]),
)

vi.mock('@/shell/connection.ts', () => ({ connectionLost: () => false }))
vi.mock('./session-store.ts', () => ({
  createSessionStore: () => ({
    rows: () => rows,
    matches: () => new Set(hits.keys()),
    hits: () => hits,
    agents: () => [],
    pending: () => 0,
    pricesVersion: () => undefined,
    loaded: () => true,
    error: () => undefined,
    contentEnabled: () => true,
    searching: () => false,
    skipped: () => 0,
  }),
}))

afterEach(() => {
  vi.restoreAllMocks()
})

it('previews and opens the visible hit as soon as a filter hides the selected session', () => {
  const pane = vi.spyOn(preview, 'PreviewPane')
  const onOpen = vi.fn<Parameters<typeof SessionBrowser>[0]['onOpen']>()
  const root = mount(() => <SessionBrowser onOpen={onOpen} />)
  const props = pane.mock.calls[0]![0]
  const list = root.querySelector('[role="listbox"]')!
  const filter = root.querySelector<HTMLInputElement>('#has-failed-tools')!
  expect(props.row?.traceId).toBe('a')
  expect(props.hit).toBe(hits.get('a'))

  // Read the live props and press Enter before the selection effect catches up with the filter.
  batch(() => {
    filter.click()
    list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(props.row?.traceId).toBe('b')
    expect(props.hit).toBe(hits.get('b'))
  })
  expect(onOpen).toHaveBeenCalledExactlyOnceWith('b', hits.get('b'))
  expect(root.querySelector('[data-testid="content-match"]')?.textContent).toContain('second reply')
  filter.click()
  expect(list.querySelector('[aria-selected="true"]')?.getAttribute('data-trace-id')).toBe('b')
})
