import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ctx, expect, openWorkspace, test } from './harness.ts'

const SESSION_ID = 's-live-follow'
const CWD = '/work/live-app'

function claudeLine(record: Record<string, unknown>): string {
  return `${JSON.stringify({ sessionId: SESSION_ID, version: '2.0.0', cwd: CWD, ...record })}\n`
}

function claudeTurn(index: number, prompt: string, inputTokens = 500 + index * 100): string {
  const base = Date.UTC(2026, 0, 1) + index * 4000
  const userTs = new Date(base).toISOString()
  const replyTs = new Date(base + 1000).toISOString()
  return [
    claudeLine({
      type: 'user',
      uuid: `live-u-${index}`,
      timestamp: userTs,
      message: { role: 'user', content: prompt },
    }),
    claudeLine({
      type: 'assistant',
      uuid: `live-a-${index}`,
      timestamp: replyTs,
      requestId: `req-live-${index}`,
      message: {
        role: 'assistant',
        model: 'claude-sonnet-4-6',
        id: `msg-live-${index}`,
        stop_reason: 'end_turn',
        usage: { input_tokens: inputTokens, output_tokens: 25 },
        content: [{ type: 'text', text: `Reply for turn ${index}` }],
      },
    }),
  ].join('')
}

function claudeCompaction(afterIndex: number, nextTurnIndex: number): string {
  const base = Date.UTC(2026, 0, 1) + nextTurnIndex * 4000
  return [
    claudeLine({
      type: 'system',
      subtype: 'compact_boundary',
      uuid: 'live-compact-boundary',
      timestamp: new Date(base).toISOString(),
      compactMetadata: {
        trigger: 'auto',
        preTokens: 4200,
        postTokens: 600,
        durationMs: 40,
        preservedSegment: {
          headUuid: `live-u-${afterIndex}`,
          anchorUuid: `live-u-${afterIndex}`,
          tailUuid: `live-a-${afterIndex}`,
        },
      },
    }),
    claudeLine({
      type: 'user',
      uuid: 'live-compact-summary',
      parentUuid: 'live-compact-boundary',
      timestamp: new Date(base + 500).toISOString(),
      isCompactSummary: true,
      isVisibleInTranscriptOnly: true,
      message: { role: 'user', content: 'Summary of earlier turns.' },
    }),
  ].join('')
}

async function createLiveSessionFile(name: string, turns: number): Promise<string> {
  const dir = join(ctx.root, `live-${name}`)
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'session.jsonl')
  const content = Array.from({ length: turns }, (_, index) => claudeTurn(index + 1, `Prompt number ${index + 1}`)).join(
    '',
  )
  await writeFile(file, content, 'utf8')
  return file
}

async function readMetric(page: import('@playwright/test').Page, label: RegExp): Promise<string | null> {
  return page.evaluate(patternSource => {
    const pattern = new RegExp(patternSource, 'i')
    for (const item of document.querySelectorAll('section dl > div')) {
      const dt = item.querySelector('dt')?.textContent.trim() ?? ''
      if (pattern.test(dt)) {
        return item.querySelector('dd')?.textContent.trim() ?? null
      }
    }
    return null
  }, label.source)
}

test('live follow streams append deltas and compaction resets while preserving UI state, and supports Pause/Resume', async ({
  page,
  launch,
}) => {
  const file = await createLiveSessionFile('preserve', 14)
  await openWorkspace(page, launch, file)

  const toggle = page.getByTestId('follow-toggle')
  await expect(toggle).toBeVisible()
  await expect(toggle).toHaveAttribute('data-state', 'live')
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => readMetric(page, /^turns?$/i)).toBe('14')

  // Select an early user row, switch inspector to Model saw, and scroll partway down (not pinned at bottom).
  const firstUserRow = page.locator('#ledger-row-e_live-u-1')
  await expect(firstUserRow).toBeVisible()
  await firstUserRow.click()
  await expect(firstUserRow).toHaveAttribute('aria-selected', 'true')
  const modelTab = page.getByRole('tab', { name: 'Model saw' })
  await modelTab.click()
  await expect(modelTab).toHaveAttribute('aria-selected', 'true')

  const ledger = page.getByTestId('ledger')
  const scrollBefore = await ledger.evaluate(el => {
    el.scrollTop = Math.max(40, Math.floor((el.scrollHeight - el.clientHeight) / 3))
    el.dispatchEvent(new Event('scroll'))
    return el.scrollTop
  })
  expect(scrollBefore).toBeGreaterThan(0)

  // 1. Tail append (delta path): header updates without reload while selection, tab, and scroll stay intact.
  await appendFile(file, claudeTurn(15, 'LIVE_APPEND_TURN_15'), 'utf8')
  await expect.poll(() => readMetric(page, /^turns?$/i), { timeout: 10_000 }).toBe('15')
  await expect(modelTab).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('model-saw')).toBeVisible()
  const scrollAfterAppend = await ledger.evaluate(el => el.scrollTop)
  expect(Math.abs(scrollAfterAppend - scrollBefore)).toBeLessThanOrEqual(2)

  // 2. Compaction (reset path): shadowedBy mutates earlier events, so server falls back to reset and timeline shows marker.
  await appendFile(file, `${claudeCompaction(15, 16)}${claudeTurn(16, 'POST_COMPACTION_TURN_16')}`, 'utf8')
  await expect.poll(() => readMetric(page, /^turns?$/i), { timeout: 10_000 }).toBe('16')
  await expect(page.locator('[data-marker=compaction]')).toHaveCount(1)
  await expect(modelTab).toHaveAttribute('aria-selected', 'true')
  const scrollAfterReset = await ledger.evaluate(el => el.scrollTop)
  expect(Math.abs(scrollAfterReset - scrollBefore)).toBeLessThanOrEqual(2)

  // 3. Pause freezes updates; Resume catches up immediately without reload.
  await toggle.click()
  await expect(toggle).toHaveAttribute('data-state', 'paused')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')

  await appendFile(file, claudeTurn(17, 'PAUSED_TURN_17'), 'utf8')
  await page.waitForTimeout(1_200)
  expect(await readMetric(page, /^turns?$/i)).toBe('16')

  await toggle.click()
  await expect(toggle).toHaveAttribute('data-state', 'live')
  await expect.poll(() => readMetric(page, /^turns?$/i), { timeout: 10_000 }).toBe('17')
})

test('live follow auto-tails newly appended rows when pinned at the bottom of the ledger', async ({ page, launch }) => {
  const file = await createLiveSessionFile('autotail', 14)
  await openWorkspace(page, launch, file)
  await expect.poll(() => readMetric(page, /^turns?$/i)).toBe('14')

  const ledger = page.getByTestId('ledger')
  await ledger.evaluate(el => {
    el.scrollTop = el.scrollHeight
    el.dispatchEvent(new Event('scroll'))
  })
  await expect(ledger).toContainText('Prompt number 14')

  await appendFile(file, claudeTurn(15, 'AUTO_TAIL_TURN_15'), 'utf8')
  await expect.poll(() => readMetric(page, /^turns?$/i), { timeout: 10_000 }).toBe('15')
  await expect(ledger).toContainText('AUTO_TAIL_TURN_15', { timeout: 10_000 })
})

test('find in session updates the count on append without moving the selection, tab or scroll', async ({
  page,
  launch,
}) => {
  const file = await createLiveSessionFile('find', 32)
  await openWorkspace(page, launch, file)
  await page.getByRole('button', { name: 'Find in session' }).click()
  const search = page.getByRole('searchbox')
  const count = page.getByRole('search').getByRole('status')
  await search.fill('Prompt number')
  await search.press('Enter')
  await expect(count).toHaveText('1 / 32')
  const model = page.getByRole('tab', { name: 'Model saw' })
  await model.click()
  const ledger = page.getByTestId('ledger')
  const top = await ledger.evaluate(element => {
    element.scrollTop = 215
    return element.scrollTop
  })
  expect(top).toBeGreaterThan(0)
  await appendFile(file, claudeTurn(33, 'Prompt number 33'), 'utf8')
  await expect(count).toHaveText('1 / 33', { timeout: 10_000 })
  await expect(model).toHaveAttribute('aria-selected', 'true')
  await expect(ledger.locator('[aria-selected=true]')).toHaveId('ledger-row-e_live-u-1')
  expect(await ledger.evaluate(element => element.scrollTop)).toBe(top)
  await search.press('Shift+Enter')
  await expect(count).toHaveText('33 / 33')
  await expect(ledger.locator('#ledger-row-e_live-u-33')).toBeInViewport()
  await expect(page.getByRole('tabpanel').locator('mark')).toHaveText('Prompt number')
})

test('bottlenecks: live results replace missing metrics without remounting the focused row or resetting the sort', async ({
  page,
  launch,
}) => {
  const file = await createLiveSessionFile('bottlenecks', 1)
  await openWorkspace(page, launch, file)
  await page.getByRole('button', { name: 'Bottlenecks' }).click()
  const panel = page.getByRole('region', { name: 'Bottlenecks' })
  await expect(panel).toContainText('No tool calls recorded.')
  const appendCall = claudeLine({
    type: 'assistant',
    uuid: 'tool-use',
    timestamp: '2026-01-01T00:00:06Z',
    message: {
      role: 'assistant',
      id: 'work',
      model: 'claude-sonnet-4-6',
      content: [{ type: 'tool_use', id: 'check', name: 'Check', input: { command: 'verify' } }],
    },
  })
  await appendFile(file, appendCall)
  const row = panel.getByRole('row', { name: /^Check / })
  await expect(row.getByRole('cell')).toHaveText(['1', '0', '—', '—', '—', '—', '—', '—', '—'], { timeout: 10_000 })
  const header = panel.getByRole('columnheader', { name: 'Failed' })
  await header.getByRole('button').click()
  const first = row.getByRole('button', { name: 'Check' })
  await first.focus()
  const result = claudeLine({
    type: 'user',
    uuid: 'tool-result',
    timestamp: '2026-01-01T00:00:06.125Z',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'check', is_error: true, content: 'broke' }],
    },
  })
  await appendFile(file, result)
  await expect(row.getByTitle('First failed result for Check')).toHaveText('1 (100%)', { timeout: 10_000 })
  await expect(row.getByTitle('Slowest call to Check')).toHaveText('125 ms')
  await expect(header).toHaveAttribute('aria-sort', 'descending')
  await expect(first).toBeFocused()
  await appendFile(file, claudeCompaction(1, 2) + claudeTurn(2, 'After compaction'))
  await expect.poll(() => readMetric(page, /^turns?$/i), { timeout: 10_000 }).toBe('2')
  await expect(first).toBeFocused()
  await expect(header).toHaveAttribute('aria-sort', 'descending')
  await row.getByTitle('First failed result for Check').click()
  await expect(page.getByRole('tabpanel')).toContainText('broke')
})
