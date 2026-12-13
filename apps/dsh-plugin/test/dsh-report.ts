import type { Browser, Page } from '@playwright/test'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect } from 'vite-plus/test'
import { collectPageErrors } from './dsh-page.ts'

async function assertNoReportFilesIn(dirs: readonly string[]): Promise<void> {
  for (const dir of dirs) {
    const entries = await readdir(dir)
    const reportEntries = entries.filter(name => name.startsWith('estela-report-'))
    expect(reportEntries, `unexpected report files written in ${dir}`).toEqual([])
  }
}

export interface VerifyDshReportOptions {
  readonly browser: Browser
  readonly page: Page
  readonly downloadDir: string
  readonly fakeHome: string
  readonly secretToken: string
  readonly cleanDirs: readonly string[]
}

/**
 * Clicks Export report inside dsh web's Estela View, verifies the downloaded HTML is redacted and
 * CSP-hardened without writing to disk on the host, and opens the downloaded file directly over
 * `file://` in a fresh Chromium page to assert report mode renders cleanly with zero errors.
 */
export async function verifyDshReportExport(options: VerifyDshReportOptions): Promise<void> {
  const { browser, page, downloadDir, fakeHome, secretToken, cleanDirs } = options
  const exportButton = page.locator('estela-workspace [data-testid="export-report"]')
  await exportButton.waitFor({ state: 'visible', timeout: 10_000 })

  const downloadPromise = page.waitForEvent('download', { timeout: 20_000 })
  await exportButton.click({ timeout: 5_000 })
  const download = await downloadPromise

  const filename = download.suggestedFilename()
  expect(filename).toMatch(/^estela-report-[A-Za-z0-9_-]+\.html$/)

  const statusEl = page.locator('estela-workspace [data-testid="export-report-status"]')
  await statusEl.waitFor({ state: 'visible', timeout: 10_000 })
  expect((await statusEl.textContent()) ?? '').toContain(filename)

  const savedPath = join(downloadDir, filename)
  await download.saveAs(savedPath)
  const html = await readFile(savedPath, 'utf8')

  // Always redacted, strict CSP, system fonts only, and nothing written by dsh to disk.
  expect(html).not.toContain(fakeHome)
  expect(html).not.toContain(secretToken)
  expect(html).toContain('~/projects/app')
  expect(html).toContain("default-src 'none'")
  expect(html).toContain("script-src 'sha256-")
  expect(html).toContain("connect-src 'none'")
  expect(html).toContain("base-uri 'none'")
  expect(html).not.toContain('@font-face')
  expect(html).not.toMatch(/\.woff2?\b/i)
  await assertNoReportFilesIn(cleanDirs)

  // Open the downloaded HTML directly over `file://` in a fresh browser context.
  const reportCtx = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    locale: 'en-US',
    colorScheme: 'light',
  })
  const reportPage = await reportCtx.newPage()
  const reportErrors = collectPageErrors(reportPage)
  try {
    await reportPage.goto(pathToFileURL(savedPath).href, { waitUntil: 'load' })
    await reportPage.getByTestId('report-banner').waitFor({ state: 'visible', timeout: 10_000 })
    await reportPage.getByTestId('timeline-plot').waitFor({ state: 'visible', timeout: 10_000 })
    await reportPage.getByTestId('ledger').waitFor({ state: 'visible', timeout: 10_000 })

    const rows = reportPage.locator('[data-testid="ledger"] [role=option]')
    expect(await rows.count()).toBeGreaterThan(0)
    const bodyText = (await reportPage.locator('#app').textContent()) ?? ''
    expect(bodyText).toContain('~/projects/app')
    expect(bodyText).not.toContain(fakeHome)
    expect(bodyText).not.toContain(secretToken)

    // Theme and language switches work inside the offline report.
    const themeBefore = await reportPage.evaluate(() => document.documentElement.dataset.theme ?? '')
    const themeSwitch = reportPage.getByTestId('theme-switch')
    await themeSwitch.click()
    await themeSwitch.click()
    const themeAfter = await reportPage.evaluate(() => document.documentElement.dataset.theme ?? '')
    expect(themeAfter).not.toBe('')
    expect(themeAfter).not.toBe(themeBefore)

    const langSwitch = reportPage.getByTestId('language-switch')
    await langSwitch.click()
    expect(await reportPage.evaluate(() => document.documentElement.lang)).toBe('zh-CN')
    expect((await reportPage.getByTestId('report-banner').textContent()) ?? '').toContain('静态报告')

    expect(reportErrors).toEqual([])
  } finally {
    await reportCtx.close()
  }
}
