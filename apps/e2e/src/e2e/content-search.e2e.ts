import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { activePanel, ctx, expect, test } from './harness.ts'

test('opens the matching reply, reasoning and paired tool output from the session browser', async ({
  page,
  launch,
}) => {
  const server = await launch({ args: ['--no-auth', '--no-open'] })
  await page.goto(server.base)
  for (const [query, text, tab, action] of [
    ['SUITE failed', 'The suite failed.', 'Input', 'enter'],
    ['at the test command', 'Look at the test command.', 'Input', 'double-click'],
    ['1 failed', '1 failed', 'Output', 'button'],
  ] as const) {
    const search = page.getByRole('searchbox')
    await search.fill(query)
    const preview = page.getByTestId('content-match')
    await expect(preview).toContainText(text)
    await expect(preview.locator('mark')).toHaveText(new RegExp(query, 'i'))
    if (action === 'enter') {
      await search.press('Enter')
    } else if (action === 'button') {
      await page.getByRole('button', { name: 'Open matching event' }).click()
    } else {
      await page.locator('[data-trace-id][aria-selected=true]').dblclick()
    }
    await expect(page).toHaveURL(/#\/s\/[0-9a-f]{24}$/)
    await expect(page.getByTestId('ledger').locator('[aria-selected=true]')).toBeVisible()
    await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true')
    await expect(activePanel(page)).toContainText(text)
    await page.goBack()
  }
})

test('--no-content-index keeps prompt search and omits reply matches', async ({ page, launch }) => {
  const server = await launch({ args: ['--no-auth', '--no-open', '--no-content-index'] })
  await page.goto(server.base)
  const search = page.getByRole('searchbox')
  await expect(search).toHaveAttribute('placeholder', 'Search titles and prompts')
  await search.fill('suite failed')
  await expect(page.getByText('No sessions match.')).toBeVisible()
  await search.fill('Run the tests')
  await expect(page.locator('[data-trace-id]').first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open session' })).toBeEnabled()
})

test('Enter before the debounce scrolls to an aliased event and opens its full text without putting the hit in history', async ({
  page,
  launch,
}) => {
  const home = await mkdtemp(join(ctx.root, 'jump-'))
  const project = join(home, '.claude/projects/app')
  await mkdir(project, { recursive: true })
  const fixture = await readFile(ctx.homes.main.claudePlain, 'utf8')
  const replies = Array.from({ length: 100 }, (_, index) =>
    JSON.stringify({
      type: 'assistant',
      uuid: index === 99 ? '@e0' : `reply-${index}`,
      timestamp: new Date(Date.UTC(2026, 0, 1, 0, 1, index)).toISOString(),
      sessionId: 's-plain',
      version: '2.0.0',
      message: {
        role: 'assistant',
        id: `later-${index}`,
        content: [
          {
            type: 'text',
            text: index === 99 ? `${'x'.repeat(4500)} <b>远程诊断</b>\u202e` : `reply ${index}`,
          },
        ],
      },
    }),
  )
  await writeFile(join(project, 'session.jsonl'), [fixture.trimEnd(), ...replies, ''].join('\n'))
  const server = await launch({ home, args: ['--no-auth', '--no-open'] })
  await page.goto(server.base)
  const search = page.getByRole('searchbox')
  await search.fill('诊断')
  const preview = page.getByTestId('content-match')
  await expect(preview).toContainText('<b>远程诊断</b><U+202E>')
  await expect(preview.locator('b')).toHaveCount(0)
  await search.fill('远程诊断')
  await search.press('Enter')
  await expect(page).toHaveURL(/#\/s\/[0-9a-f]{24}$/)
  const selection = page.getByTestId('ledger').locator('[aria-selected=true]')
  await expect(selection).toBeInViewport()
  await expect(activePanel(page)).toContainText('远程诊断')
  await page.reload()
  await expect(page.getByTestId('ledger')).toBeVisible()
  await expect(selection).toHaveCount(0)
})
