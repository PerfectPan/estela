import type { BrowserContext, Page } from '@playwright/test'
import { expect } from 'vite-plus/test'
import * as z from 'zod/mini'
import { CHANNEL } from '../src/contract/channel.ts'
import { decodeTraceViewOrDelta, isTraceViewAppend } from '../src/contract/view-codec.ts'
import { rpcPost } from './dsh-harness.ts'
import {
  collectPageErrors,
  cookieHeaderOf,
  openSidebarSession,
  parseOpenTraceId,
  parseRpcOk,
  readWorkspaceGeometry,
} from './dsh-page.ts'
import type { MockAnthropicServer } from './mock-llm.ts'

const renameValueSchema = z.object({
  title: z.string(),
  seq: z.number(),
})

export async function verifyDsh9LiveFollow(
  port: number,
  page: Page,
  ctx: BrowserContext,
  session: { readonly id: string; readonly logPath: string; readonly lastSeq: number; readonly lastTurn: number },
  mockLlm: MockAnthropicServer,
  appendFrame: (startSeq: number, turn: number) => void,
  marker: string,
): Promise<void> {
  const estelaRpcs: string[] = []
  const consoleErrors = collectPageErrors(page)
  page.on('request', req => {
    const match = /\/estela\/(.+?)(?:\?|$)/.exec(req.url())
    if (match?.[1]) {
      estelaRpcs.push(match[1])
    }
  })

  await openSidebarSession(page, session.id, { selectEstela: true })
  const toggle = page.locator('estela-workspace [data-testid="follow-toggle"]')
  await toggle.waitFor({ state: 'visible', timeout: 10_000 })
  expect(await toggle.getAttribute('data-state')).toBe('live')

  const header = page.locator('estela-workspace [data-testid="embedded-header"]')
  await header.waitFor({ state: 'visible', timeout: 10_000 })
  expect(await header.getAttribute('aria-label')).toBe('Estela primary smoke')

  const before = await readWorkspaceGeometry(page)
  expect(before.hasError).toBe(false)
  expect(before.turns).toBe('2')
  expect(before.requests).toBe('2')
  expect(before.shadowText).not.toContain(marker)

  // Pin scroll to bottom and mark the element instance to prove live updates auto-tail without remounting.
  await page.evaluate(() => {
    const ws = document.querySelector('estela-workspace')
    ws?.setAttribute('data-live-instance', 'kept')
    const ledger = ws?.shadowRoot?.querySelector('[data-testid="ledger"]')
    if (ledger) {
      ledger.scrollTop = ledger.scrollHeight
    }
  })

  const cookie = await cookieHeaderOf(ctx)

  // 1. Run a real multi-step streaming `session/prompt` turn through dsh against the local mock SSE server.
  parseRpcOk(
    await rpcPost(
      port,
      '/api',
      'session/selectModel',
      { args: { request: { sessionId: session.id, provider: 'deepseek-official', model: 'deepseek-flash' } } },
      { cookie },
    ),
  )

  const rpcsBeforePrompt = estelaRpcs.length
  const promptText = 'DSH9_LIVE_PROMPT: read hello.txt and reply'
  parseRpcOk(
    await rpcPost(
      port,
      '/api',
      'session/prompt',
      {
        args: {
          request: {
            requestId: 'dsh9-live-stream-req-1',
            sessionId: session.id,
            mode: 'queue',
            content: [{ type: 'text', text: promptText }],
          },
        },
      },
      { cookie },
    ),
  )

  // While step 2 is held open (`running === true`), step 1's user prompt, thinking, request, and `read`
  // tool call must already stream into Estela automatically with zero user clicks.
  await mockLlm.waitForStep2Start()
  await expect.poll(async () => (await readWorkspaceGeometry(page)).turns, { timeout: 10_000 }).toBe('3')
  await expect
    .poll(async () => Number((await readWorkspaceGeometry(page)).requests), { timeout: 10_000 })
    .toBeGreaterThanOrEqual(3)
  await expect
    .poll(async () => (await readWorkspaceGeometry(page)).shadowText, { timeout: 10_000 })
    .toContain('DSH9_LIVE_PROMPT')

  // Release step 2: final streamed reply tokens settle and `running` returns to false.
  mockLlm.releaseStep2()
  await expect.poll(async () => (await readWorkspaceGeometry(page)).requests, { timeout: 15_000 }).toBe('4')
  await expect
    .poll(async () => (await readWorkspaceGeometry(page)).shadowText, { timeout: 15_000 })
    .toContain(mockLlm.finalMarker)

  // Verify bounded RPCs (transient SSE chunks did not spam trace/view), pinned auto-tail, and zero remounts.
  const turnTraceViews = estelaRpcs.slice(rpcsBeforePrompt).filter(ep => ep === 'trace/view').length
  expect(turnTraceViews).toBeGreaterThanOrEqual(2)
  expect(turnTraceViews).toBeLessThanOrEqual(8)
  const distFromBottom = await page.evaluate(() => {
    const ledger = document.querySelector('estela-workspace')?.shadowRoot?.querySelector('[data-testid="ledger"]')
    return ledger ? Math.round(ledger.scrollHeight - ledger.scrollTop - ledger.clientHeight) : -1
  })
  expect(distFromBottom).toBeGreaterThanOrEqual(0)
  expect(distFromBottom).toBeLessThanOrEqual(24)
  expect(
    await page.evaluate(() => document.querySelector('estela-workspace')?.getAttribute('data-live-instance')),
  ).toBe('kept')

  // Allow the run-end settle + single trailing retry to settle, then confirm zero idle polling over 2.5 s.
  await page.waitForTimeout(1_200)
  const rpcsWhenIdle = estelaRpcs.length
  await page.waitForTimeout(2_500)
  expect(estelaRpcs.slice(rpcsWhenIdle)).toEqual([])

  // 2. Drive a durable `session/rename` update through dsh and verify zero-click automatic title refresh.
  const autoTitle = 'Estela auto-live title'
  const renameRes = await rpcPost(
    port,
    '/api',
    'session/rename',
    { args: { request: { sessionId: session.id, title: autoTitle } } },
    { cookie },
  )
  const renamed = z.parse(renameValueSchema, parseRpcOk(renameRes))
  expect(renamed.title).toBe(autoTitle)
  await expect.poll(async () => await header.getAttribute('aria-label'), { timeout: 10_000 }).toBe(autoTitle)
  await page.waitForTimeout(900)

  const prevTraceId = parseOpenTraceId(
    await rpcPost(port, CHANNEL, 'session/open', { sessionId: session.id }, { cookie }),
  )

  // 3. Direct disk append while idle must not trigger idle polling.
  appendFrame(Math.max(session.lastSeq, renamed.seq) + 1, session.lastTurn + 2)
  await page.waitForTimeout(600)
  const afterAppend = await readWorkspaceGeometry(page)
  expect(afterAppend.turns).toBe('3')
  expect(afterAppend.shadowText).not.toContain(marker)

  // 4. Worker returns a compact TraceViewAppend delta when sinceTraceId is supplied.
  const nextTraceId = parseOpenTraceId(
    await rpcPost(port, CHANNEL, 'session/open', { sessionId: session.id }, { cookie }),
  )
  expect(nextTraceId).not.toBe(prevTraceId)
  const deltaRes = await rpcPost(
    port,
    CHANNEL,
    'trace/view',
    { traceId: nextTraceId, sinceTraceId: prevTraceId },
    { cookie },
  )
  const delta = await decodeTraceViewOrDelta(parseRpcOk(deltaRes))
  expect(isTraceViewAppend(delta)).toBe(true)
  expect('events' in delta && delta.events.length).toBeGreaterThan(0)

  // 5. Pause then Resume catches up in place via refresh(current) without remounting or reloading.
  await toggle.click({ timeout: 5_000 })
  expect(await toggle.getAttribute('data-state')).toBe('paused')
  await toggle.click({ timeout: 5_000 })
  expect(await toggle.getAttribute('data-state')).toBe('live')

  await expect.poll(async () => (await readWorkspaceGeometry(page)).turns, { timeout: 10_000 }).toBe('4')
  await page.evaluate(() => {
    const ledger = document.querySelector('estela-workspace')?.shadowRoot?.querySelector('[data-testid="ledger"]')
    if (ledger) {
      ledger.scrollTop = ledger.scrollHeight
    }
  })
  await expect.poll(async () => (await readWorkspaceGeometry(page)).shadowText, { timeout: 10_000 }).toContain(marker)
  expect(
    await page.evaluate(() => document.querySelector('estela-workspace')?.getAttribute('data-live-instance')),
  ).toBe('kept')
  expect(consoleErrors).toEqual([])
}
