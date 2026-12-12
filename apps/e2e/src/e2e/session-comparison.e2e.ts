import type { Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeCostTrace } from '../cost-trace.ts'
import { ctx, expect, openWorkspace, test } from './harness.ts'

/** Three discoverable runs. The middle one has a failed tool, shorter output and twice the input. */
async function runs(slug: string) {
  const home = join(ctx.root, slug)
  const dir = join(home, '.claude/projects/retries')
  await mkdir(dir, { recursive: true })
  for (const [index, name] of ['Alpha', 'Beta', 'Gamma'].entries()) {
    const sessionId = 'session-' + name
    const failed = index === 1
    const content = [
      { type: 'user', message: { role: 'user', content: name + ' run' } },
      {
        type: 'assistant',
        requestId: 'req',
        message: {
          role: 'assistant',
          id: 'msg',
          stop_reason: 'tool_use',
          model: 'claude-sonnet-4-5-20250929',
          usage: { input_tokens: 10_000 * (index + 1), output_tokens: 2000 },
          content: [{ type: 'tool_use', id: 'call', name: 'Bash', input: {} }],
        },
      },
      {
        type: 'user',
        message: {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'call', is_error: failed, content: failed ? 'fail' : 'x'.repeat(5000) },
          ],
        },
      },
      { type: 'system', subtype: 'turn_duration', durationMs: 1000 * (index + 1) },
    ].map((record, seq) =>
      JSON.stringify({
        ...record,
        uuid: 'event-' + seq,
        sessionId,
        version: '2.0.0',
        cwd: '/work/retries',
        timestamp: new Date(Date.UTC(2026, 0, index + 1) + seq * 1000).toISOString(),
      }),
    )
    await writeFile(join(dir, sessionId + '.jsonl'), content.join('\n') + '\n')
  }
  return home
}

function totals(page: Page, label: string, table = 'Session totals') {
  return page
    .getByRole('table', { name: table })
    .getByRole('row')
    .filter({
      has: page.getByRole('rowheader', { name: label, exact: true }),
    })
    .getByRole('cell')
}

async function select(page: Page, query: string) {
  const dialog = page.getByRole('dialog')
  const search = dialog.getByRole('searchbox')
  await expect(search).toBeFocused()
  await search.fill(query)
  await dialog.getByRole('button').filter({ hasText: query }).click()
  await expect(dialog).toHaveCount(0)
}

test('compare two cold browser sessions, swap without loading, change either side, reload and open a workspace', async ({
  page,
  launch,
}) => {
  const home = await runs('compare-browser')
  const server = await launch({ args: ['--no-auth', '--no-open'], home })
  const loads: string[] = []
  const unexpected: string[] = []
  page.on('websocket', socket => {
    socket.on('framesent', ({ payload }) => {
      if (String(payload).includes('load-trace')) {
        loads.push(String(payload))
      }
      if (/follow-trace|get-event/.test(String(payload))) {
        unexpected.push(String(payload))
      }
    })
  })
  await page.goto(server.base)
  const row = (name: string) => page.getByRole('option').filter({ hasText: name })
  await row('Alpha run').click()
  const a = await row('Alpha run').getAttribute('data-trace-id')
  const b = await row('Beta run').getAttribute('data-trace-id')
  const third = await row('Gamma run').getAttribute('data-trace-id')
  const compare = page.getByRole('button', { name: 'Compare sessions' })
  await compare.click()
  const dialog = page.getByRole('dialog', { name: 'Choose session B' })
  await expect(dialog.getByRole('button').filter({ hasText: 'Alpha run' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(compare).toBeFocused()
  await compare.click()
  await select(page, 'Beta run')
  await expect(page).toHaveURL(server.base + '#/compare/' + a + '/' + b)
  await expect(totals(page, 'Input tokens')).toHaveText(['10,000', '20,000', '+10,000'])
  await expect(totals(page, 'List cost')).toHaveText(['$0.06', '$0.09', '+$0.03'])
  await expect(totals(page, 'Failed tools')).toHaveText(['0', '1', '+1'])
  await expect(totals(page, 'Output speed (beta)')).toHaveText(['—', '—', '—'])
  await expect(totals(page, 'Duration', 'Individual request peaks')).toHaveText(['—', '—', '—'])
  const tools = page.getByRole('table', { name: 'Tool calls' })
  await expect(tools.getByRole('rowgroup').filter({ hasText: 'Bash' }).getByRole('cell')).toHaveText([
    '1',
    '1',
    '0',
    '0%',
    '1 sec',
    '4,096 B*',
    '1',
    '1',
    '1',
    '100%',
    '1 sec',
    '4 B',
    '0',
    '0',
    '+1',
    '+100 pp',
    '0 ms',
    '—',
  ])
  await expect(page.getByText(/Some output was shortened/)).toBeVisible()
  await expect(page.getByText(/LiteLLM \d{4}-/).first()).toBeVisible()
  expect(loads).toHaveLength(2)
  await page.getByRole('link', { name: 'Swap A/B' }).click()
  await expect(page).toHaveURL(server.base + '#/compare/' + b + '/' + a)
  await expect(totals(page, 'Input tokens')).toHaveText(['20,000', '10,000', '−10,000'])
  expect(loads).toHaveLength(2)
  await page.getByRole('button', { name: 'Change A' }).click()
  await select(page, 'Gamma run')
  await expect(totals(page, 'Input tokens')).toHaveText(['30,000', '10,000', '−20,000'])
  expect(loads).toHaveLength(3)
  await page.getByRole('button', { name: 'Change B' }).click()
  await select(page, 'Beta run')
  await expect(page).toHaveURL(server.base + '#/compare/' + third + '/' + b)
  await expect(totals(page, 'Input tokens')).toHaveText(['30,000', '20,000', '−10,000'])
  expect(loads).toHaveLength(4)
  await page.reload()
  await expect(totals(page, 'Input tokens')).toHaveText(['30,000', '20,000', '−10,000'])
  await page.getByTestId('language-switch').click()
  await expect(page.getByRole('heading', { name: '对比会话' })).toHaveCount(1)
  await expect(totals(page, '输入 Token', '会话汇总')).toHaveText(['30,000', '20,000', '−10,000'])
  await expect(page.getByRole('table', { name: '工具调用' })).toContainText('百分点')
  await page.keyboard.press('Control+k')
  const chinesePicker = page.getByRole('dialog', { name: '选择会话 B' })
  await expect(chinesePicker.getByRole('searchbox')).toBeFocused()
  await chinesePicker.getByRole('searchbox').fill('gamma')
  await expect(chinesePicker.getByText('没有其他可读取的会话。')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(chinesePicker.getByRole('searchbox')).toHaveValue('')
  await expect(chinesePicker.getByText('Alpha run')).toBeVisible()
  await chinesePicker.getByRole('button', { name: '取消' }).click()
  await expect(chinesePicker).toHaveCount(0)
  expect(unexpected).toEqual([])
  await expect(page.getByRole('link', { name: '打开 A' })).toHaveAttribute('href', '#/s/' + third)
  await page.getByRole('link', { name: '打开 B' }).click()
  await expect(page).toHaveURL(server.base + '#/s/' + b)
  await expect(page.getByTestId('ledger')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('table', { name: '会话汇总' })).toBeVisible()
  await page.getByRole('link', { name: '会话', exact: true }).click()
  await expect(page.getByRole('listbox')).toBeVisible()
})

test('compare from a workspace outside discovery and disclose unpriced records and one-sided tools', async ({
  page,
  launch,
}) => {
  const home = await runs('compare-workspace')
  const file = join(home, 'extra.trace.json')
  await writeCostTrace(file)
  const server = await openWorkspace(page, launch, file, { home })
  await page.getByRole('button', { name: 'Compare sessions' }).click()
  await select(page, 'Alpha run')
  await expect(page).toHaveURL(new RegExp('#/compare/' + server.traceId + '/[0-9a-f]{24}$'))
  await expect(totals(page, 'List cost')).toHaveText(['$0.08 1 of 4 unpriced', '$0.06', '—'])
  await expect(totals(page, 'Input tokens')).toHaveText(['58,000', '10,000', '−48,000'])
  await expect(totals(page, 'Subagents')).toHaveText(['1', '0', '−1'])
  const task = page.getByRole('table', { name: 'Tool calls' }).getByRole('rowgroup').filter({ hasText: 'Task' })
  await expect(task.getByRole('row').nth(1).getByRole('cell')).toHaveText(['—', '—', '—', '—', '—', '—'])
  await expect(page.getByRole('region', { name: 'A', exact: true })).toContainText('claude-test')
  await page.getByRole('link', { name: 'Open A' }).click()
  await expect(page.getByTestId('ledger')).toBeVisible()
  await expect(page).toHaveURL(server.base + '#/s/' + server.traceId)
})

test('invalid and repeated ids never start a comparison, a missing or unreadable side leaves the other usable', async ({
  page,
  launch,
}) => {
  const server = await launch({ args: ['--no-open', '--no-auth'] })
  const absent = 'f'.repeat(24)
  const target = (a: string, b: string) => server.base + '#/compare/' + a + '/' + b
  await page.goto(target(absent, '%2Ftmp%2Fprivate'))
  await expect(page.getByRole('alert')).toContainText('Invalid comparison link')
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.goto(target(absent, absent))
  await expect(page.getByRole('alert')).toContainText('two different sessions')
  const unreadable = page.getByRole('option').filter({ hasText: 'Could not read' })
  await unreadable.click()
  await expect(page.getByRole('button', { name: 'Compare sessions' })).toBeDisabled()
  const broken = (await unreadable.getAttribute('data-trace-id'))!
  const available = (await page
    .locator('[data-agent=claude-code][data-trace-id]')
    .filter({ hasText: 'Run the tests' })
    .getAttribute('data-trace-id'))!
  await page.goto(target(absent, available))
  const a = page.getByRole('region', { name: 'A', exact: true })
  await expect(a.getByRole('alert')).toContainText('no longer available')
  await expect(page.getByRole('link', { name: 'Open B' })).toHaveAttribute('href', '#/s/' + available)
  await expect(page.getByRole('table')).toHaveCount(0)
  await a.getByRole('button', { name: 'Try again' }).click()
  await expect(a.getByRole('alert')).toContainText('no longer available')
  await page.goto(target(available, broken))
  await expect(page.getByRole('region', { name: 'B', exact: true }).getByRole('alert')).toContainText(
    'unknown format generation',
  )
  await expect(a.getByRole('link', { name: 'Open A' })).toBeVisible()
  await page.getByRole('button', { name: 'Change B' }).click()
  const picker = page.getByRole('dialog')
  await expect(picker.getByRole('button').filter({ hasText: 'Could not read' })).toBeDisabled()
  await picker.getByRole('searchbox').fill('Start the task')
  await picker.getByRole('button').filter({ hasText: 'Start the task' }).first().click()
  await expect(totals(page, 'Individual requests')).toHaveText(['2', '5', '+3'])
  await expect(totals(page, 'Compactions')).toHaveText(['0', '1', '+1'])
  await expect(page.locator('.context-series').last().locator('[stroke-dasharray]')).toHaveCount(1)
})

test('both load progress and a dropped socket are recoverable without losing the pair', async ({ page, launch }) => {
  const home = await runs('compare-connection')
  const server = await launch({ args: ['--no-auth', '--no-open'], home })
  const gate = Promise.withResolvers<void>()
  let drop: () => Promise<void>
  await page.routeWebSocket('**/*', socket => {
    const backend = socket.connectToServer()
    drop = () => socket.close()
    socket.onMessage(async message => {
      if (String(message).includes('get-trace-view')) {
        await gate.promise
      }
      backend.send(message)
    })
  })
  await page.goto(server.base)
  const row = (name: string) => page.getByRole('option').filter({ hasText: name })
  const a = await row('Alpha run').getAttribute('data-trace-id')
  const b = await row('Beta run').getAttribute('data-trace-id')
  const url = server.base + '#/compare/' + a + '/' + b
  await page.goto(url)
  await expect(page.getByRole('progressbar')).toBeVisible()
  await expect(page.getByText('Waiting for the other session…')).toBeVisible()
  gate.resolve()
  await expect(totals(page, 'Input tokens')).toHaveText(['10,000', '20,000', '+10,000'])
  await drop!()
  const banner = page.getByTestId('connection-lost')
  await expect(banner).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change A' })).toBeDisabled()
  await expect(totals(page, 'Input tokens')).toHaveText(['10,000', '20,000', '+10,000'])
  await banner.getByRole('button', { name: 'Reload' }).click()
  await expect(page).toHaveURL(url)
  await expect(banner).toHaveCount(0)
  await expect(totals(page, 'Input tokens')).toHaveText(['10,000', '20,000', '+10,000'])
})

test('comparison isolates recorded text, distinguishes aggregates and keeps compact layouts usable', async ({
  page,
  launch,
}) => {
  const home = await runs('compare-safe')
  const file = join(home, 'outside.trace.json')
  const records = [
    { kind: 'user', payload: { text: 'start' } },
    {
      kind: 'request',
      payload: {
        model: 'listed\u202e',
        usage: { inputTokens: 100, outputTokens: 10 },
        granularity: 'session',
        durationMs: 900,
      },
    },
    { kind: 'tool_call', payload: { name: 'Run\u2067<svg onload=bad()>', callId: 'x' } },
  ]
  await writeFile(
    file,
    JSON.stringify({
      schema: 'estela',
      agent: 'demo\u2068reader',
      agentVersion: '1.0\u2069',
      session: { id: 'test', cwd: '/work/\u202dtest', title: 'Unsafe\u202e<img src=bad>' },
      capabilities: ['requests', 'usage', 'durations'],
      agents: [{ id: 'main' }],
      skipped: [
        { file: 'demo', line: 4, reason: 'invalid' },
        { file: 'demo', line: 5, reason: 'invalid' },
      ],
      events: records.map((event, seq) => ({
        ...event,
        id: 'e' + seq,
        seq,
        ts: seq + 1,
        source: { file: 'demo', line: seq + 1, offset: seq, length: 1 },
      })),
    }),
  )
  const server = await launch({ args: [file, '--no-auth', '--no-open'], home })
  await page.goto(server.base)
  const second = await page.getByRole('option').filter({ hasText: 'Beta run' }).getAttribute('data-trace-id')
  await page.goto(server.base + '#/compare/' + server.traceId + '/' + second)
  const a = page.getByRole('region', { name: 'A', exact: true })
  await expect(a).toContainText('Unsafe<U+202E><img src=bad>')
  await expect(a).toContainText('/work/<U+202D>test')
  await expect(a).toContainText('listed<U+202E>')
  await expect(a).toContainText('demo<U+2068>reader')
  await expect(a).toContainText('1.0<U+2069>')
  await expect(a).toContainText('Log records skipped before comparison (2)')
  await expect(page.locator('main img, main svg[onload]')).toHaveCount(0)
  await expect(page.getByRole('table', { name: 'Tool calls' })).toContainText('Run<U+2067><svg onload=bad()>')
  await expect(totals(page, 'Individual requests')).toHaveText(['—', '1', '—'])
  await expect(totals(page, 'Input tokens', 'Individual request peaks')).toHaveText(['—', '20,000', '—'])
  await expect(totals(page, 'List cost')).toHaveText(['— 1 of 1 unpriced', '$0.09', '—'])
  await expect(page.getByText('No individual requests recorded.')).toBeVisible()
  await expect(a).toContainText('Turn or session totals')
  await page.getByTestId('theme-switch').click()
  await page.getByTestId('theme-switch').click()
  for (const width of [1024, 390]) {
    await page.setViewportSize({ width, height: 768 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await expect(page.getByRole('button', { name: 'Search sessions' })).toBeInViewport()
    await expect(totals(page, 'Input tokens').last()).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('button', { name: 'Change A' })).toBeInViewport()
  }
})
