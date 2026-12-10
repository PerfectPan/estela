import type { BrowserContext, Page } from '@playwright/test'
import { expect } from 'vite-plus/test'
import * as z from 'zod/mini'
import { CHANNEL } from '../src/contract/channel.ts'
import { decodeTraceViewOrDelta, isTraceViewAppend } from '../src/contract/view-codec.ts'
import { rpcPost } from './dsh-harness.ts'
import { cookieHeaderOf, openSidebarSession, parseOpenTraceId, parseRpcOk, readWorkspaceGeometry } from './dsh-page.ts'

const renameValueSchema = z.object({
  title: z.string(),
  seq: z.number(),
})

export async function verifyDsh9LiveFollow(
  port: number,
  page: Page,
  ctx: BrowserContext,
  session: { readonly id: string; readonly logPath: string; readonly lastSeq: number; readonly lastTurn: number },
  appendFrame: (startSeq: number) => void,
  marker: string,
): Promise<void> {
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

  await page.evaluate(() => {
    document.querySelector('estela-workspace')?.setAttribute('data-live-instance', 'kept')
  })

  const cookie = await cookieHeaderOf(ctx)

  // 1. Drive a real durable update through dsh (`session/rename`): the already-live view must
  // update automatically from `ctx.sessions.binding(sessionId)` with no user click or reload.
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
  expect(
    await page.evaluate(() => document.querySelector('estela-workspace')?.getAttribute('data-live-instance')),
  ).toBe('kept')

  const prevTraceId = parseOpenTraceId(
    await rpcPost(port, CHANNEL, 'session/open', { sessionId: session.id }, { cookie }),
  )

  // 2. Direct disk append while idle must not trigger idle polling.
  appendFrame(Math.max(session.lastSeq, renamed.seq) + 1)
  await page.waitForTimeout(600)
  const afterAppend = await readWorkspaceGeometry(page)
  expect(afterAppend.turns).toBe(before.turns)
  expect(afterAppend.shadowText).not.toContain(marker)

  // 3. Worker returns a compact TraceViewAppend delta when sinceTraceId is supplied.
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

  // 4. Pause then Resume catches up in place via refresh(current) without remounting or reloading.
  await toggle.click({ timeout: 5_000 })
  expect(await toggle.getAttribute('data-state')).toBe('paused')
  await toggle.click({ timeout: 5_000 })
  expect(await toggle.getAttribute('data-state')).toBe('live')

  await expect.poll(async () => (await readWorkspaceGeometry(page)).turns, { timeout: 10_000 }).toBe('3')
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
}
