import { execFile } from 'node:child_process'
import { join } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { activePanel, ctx, expect, openWorkspace, test } from './harness.ts'
import { writeTranscriptFixture } from './transcript-fixture.ts'

async function fixture(name: string): Promise<string> {
  const file = join(ctx.root, name + '.trace.json')
  const events = [
    { id: 'u', kind: 'user', ts: 10, payload: { text: 'Investigate the slowdown' } },
    {
      id: 'r',
      kind: 'request',
      ts: 50,
      payload: { model: 'claude-sonnet-4-5-20250929', usage: { inputTokens: 10_000, outputTokens: 2000 } },
    },
    { id: 'orphan', kind: 'tool_result', ts: 70, payload: { callId: 'shared', output: 'unrelated', isError: true } },
    { id: 'spawn', kind: 'tool_call', ts: 100, payload: { callId: 'spawn', name: 'Task' } },
    { id: 'big', kind: 'tool_call', ts: 200, payload: { callId: 'big', name: 'Run', args: { cmd: 'list all' } } },
    {
      id: 'long',
      kind: 'tool_result',
      ts: 300,
      payload: { callId: 'big', output: 'x'.repeat(5000) + 'end of full output' },
    },
    { id: 'slow', kind: 'tool_call', ts: 400, payload: { callId: 'shared', name: 'Run', args: { cmd: 'sync files' } } },
    {
      id: 'child',
      kind: 'request',
      agentId: 'worker',
      ts: 450,
      payload: { model: 'no-such-price', durationMs: 375, usage: { inputTokens: 20_000, outputTokens: 30 } },
    },
    { id: 'read', kind: 'tool_call', agentId: 'worker', ts: 500, payload: { callId: 'shared', name: 'Read' } },
    { id: 'nested', kind: 'tool_result', agentId: 'worker', ts: 650, payload: { callId: 'shared', output: '树' } },
    {
      id: 'total',
      kind: 'request',
      ts: 850,
      payload: { granularity: 'turn', usage: { inputTokens: 50_000 }, durationMs: 9999 },
    },
    { id: 'pending', kind: 'tool_call', ts: 900, payload: { callId: 'pending', name: 'Run' } },
    { id: 'wait', kind: 'tool_call', ts: 920, payload: { callId: 'wait', name: 'Wait' } },
    { id: 'done', kind: 'tool_result', ts: 1000, payload: { callId: 'spawn', output: 'ok' } },
    {
      id: 'failed',
      kind: 'tool_result',
      ts: 1900,
      payload: { callId: 'shared', isError: true, output: 'sync failed' },
    },
  ].map((event, seq) => ({ ...event, seq, source: { file: 'trace', offset: seq, length: 1, line: seq + 1 } }))
  await writeTranscriptFixture({
    file,
    sessionId: name,
    events,
    capabilities: ['requests', 'usage', 'subagents'],
    agents: [{ id: 'main' }, { id: 'worker', parentId: 'main', spawnEventId: 'spawn', title: 'Worker' }],
  })
  return file
}

test('bottlenecks: rank whole-session tools and reveal calls, results and peaks through filters and folded lanes', async ({
  page,
  launch,
}) => {
  await openWorkspace(page, launch, await fixture('bottlenecks'))
  const ledger = page.getByTestId('ledger')
  const selected = ledger.locator('[aria-selected=true]')
  const toggle = page.getByRole('button', { name: 'Bottlenecks' })
  const panel = page.getByRole('region', { name: 'Bottlenecks' })
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(panel).toHaveCount(0)
  await ledger.locator('[data-row-type=turn]').first().click()
  await page.getByRole('radio', { name: 'Requests', exact: true }).click()
  await page.getByTestId('brush-to').press('Shift+ArrowLeft')
  await toggle.click()
  await expect(panel).toBeInViewport()
  await expect(page.getByTestId('timeline-range')).toContainText('selected')
  await expect(panel).toContainText('Unpaired results (1) include 1 marked failed')
  await expect(panel).toContainText('Some output was shortened')
  await expect(panel).toContainText('1 of 2 requests unpriced')
  await expect(panel).toContainText('Excludes turn and session totals (1)')
  await expect(panel).toContainText(/LiteLLM \d{4}-\d{2}-\d{2} · [0-9a-f]{7}/)
  const table = panel.getByRole('table', { name: 'Tool calls' })
  const run = table.getByRole('row', { name: /^Run / })
  await expect(run.getByRole('cell')).toHaveText([
    '3',
    '2',
    '1 (50%)',
    '2',
    '1.6 sec',
    '800 ms',
    '1.5 sec',
    '4.1 kB*',
    '4.1 kB*',
  ])
  await expect(table.getByRole('row', { name: /^Wait / }).getByRole('cell')).toHaveText([
    '1',
    '0',
    '—',
    '—',
    '—',
    '—',
    '—',
    '—',
    '—',
  ])
  await expect(table.getByRole('rowheader').first()).toHaveText('Run')
  await table.getByRole('button', { name: 'Slowest', exact: true }).click()
  await table.getByRole('button', { name: 'Slowest', exact: true }).click()
  await expect(table.getByRole('rowheader')).toHaveText(['Read', 'Task', 'Run', 'Wait'])
  await run.getByTitle('First failed result for Run').click()
  await expect(page.getByTestId('timeline-range')).not.toContainText('selected')
  await expect(page.getByRole('radio', { name: 'All events' })).toHaveAttribute('aria-checked', 'true')
  await expect(selected).toHaveId('ledger-row-e_slow')
  await expect(selected).toBeInViewport()
  await expect(activePanel(page)).toContainText('sync failed')
  await run.getByTitle('Slowest call to Run').click()
  await expect(activePanel(page)).toContainText('sync files')
  await run.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(selected).toHaveId('ledger-row-e_big')
  await expect(activePanel(page)).toContainText('list all')
  await run.getByTitle('Largest visible output from Run').click()
  await expect(activePanel(page)).toContainText('end of full output')
  await panel.getByTitle('Largest visible output from Read').click()
  await expect(selected).toHaveId('ledger-row-e_read')
  await expect(activePanel(page)).toContainText('树')
  await panel.getByRole('button', { name: /20k/ }).click()
  await expect(selected).toHaveId('ledger-row-e_child')
  await expect(selected).toBeInViewport()
  await expect(activePanel(page)).toContainText('no-such-price')
  const cost = panel.getByRole('button', { name: /\$0\.06/ })
  await cost.click()
  await expect(selected).toHaveId('ledger-row-e_r')
  await expect(page.getByRole('tab', { name: 'Input' })).toHaveAttribute('aria-selected', 'true')
  await cost.press('Escape')
  await expect(toggle).toBeFocused()
  await expect(panel).toHaveCount(0)
  await expect(page.getByTestId('brush-to')).toBeVisible()
  await expect(selected).toBeInViewport()
})

test('bottlenecks: a file report opens capped output and a request without network access', async ({ page }) => {
  const file = await fixture('bottlenecks-report')
  const out = join(ctx.root, 'bottlenecks-report')
  await promisify(execFile)(ctx.node, [ctx.bin, 'build', file, '--out-dir', out], {
    cwd: ctx.root,
    env: { ...process.env, HOME: ctx.homes.main.home },
  })
  const network: string[] = []
  page.on('request', request => {
    if (request.url().startsWith('http')) {
      network.push(request.url())
    }
  })
  page.on('websocket', socket => network.push(socket.url()))
  await page.setViewportSize({ width: 1024, height: 720 })
  await page.goto(pathToFileURL(join(out, 'index.html')).href)
  await page.getByRole('button', { name: 'Bottlenecks' }).click()
  const panel = page.getByRole('region', { name: 'Bottlenecks' })
  const largest = panel.getByTitle('Largest visible output from Run')
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await expect(largest).toHaveText('4.1 kB*')
  await expect(largest).toHaveAttribute('title', 'Largest visible output from Run · 4,096 B')
  await largest.click()
  await expect(activePanel(page)).toContainText('end of full output')
  await expect(largest).toHaveText('4.1 kB*')
  await panel.getByRole('button', { name: /375 ms/ }).click()
  await expect(activePanel(page)).toContainText('no-such-price')
  expect(network).toEqual([])
})
