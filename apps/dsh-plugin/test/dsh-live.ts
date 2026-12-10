import type { BrowserContext, Page } from '@playwright/test'
import { expect } from 'vite-plus/test'
import { CHANNEL } from '../src/contract/channel.ts'
import { decodeTraceViewOrDelta, isTraceViewAppend } from '../src/contract/view-codec.ts'
import { rpcPost } from './dsh-harness.ts'
import { cookieHeaderOf, openSidebarSession, parseOpenTraceId, parseRpcOk, readWorkspaceGeometry } from './dsh-page.ts'

export async function verifyDsh9LiveFollow(
  port: number,
  page: Page,
  ctx: BrowserContext,
  session: { readonly id: string; readonly logPath: string; readonly lastSeq: number; readonly lastTurn: number },
  appendFrame: () => void,
  marker: string,
): Promise<void> {
  await openSidebarSession(page, session.id, { selectEstela: true })
  const toggle = page.locator('estela-workspace [data-testid="follow-toggle"]')
  await toggle.waitFor({ state: 'visible', timeout: 10_000 })
  expect(await toggle.getAttribute('data-state')).toBe('live')

  const before = await readWorkspaceGeometry(page)
  expect(before.hasError).toBe(false)
  expect(before.turns).toBe('2')
  expect(before.requests).toBe('2')
  expect(before.shadowText).not.toContain(marker)

  const cookie = await cookieHeaderOf(ctx)
  const prevTraceId = parseOpenTraceId(
    await rpcPost(port, CHANNEL, 'session/open', { sessionId: session.id }, { cookie }),
  )

  // Direct disk append while idle must not trigger idle polling.
  appendFrame()
  await page.waitForTimeout(600)
  const afterAppend = await readWorkspaceGeometry(page)
  expect(afterAppend.turns).toBe(before.turns)
  expect(afterAppend.shadowText).not.toContain(marker)

  // Worker returns a compact TraceViewAppend delta when sinceTraceId is supplied.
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

  // Pause then Resume catches up in place via refresh(current) without remounting or reloading.
  await page.evaluate(() => {
    document.querySelector('estela-workspace')?.setAttribute('data-live-instance', 'kept')
  })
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
