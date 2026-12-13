import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import solid from 'vite-plugin-solid'
import { build } from 'vite-plus'
import { REPORT_DATA_PLACEHOLDER, reportCspMeta, scriptSafe } from '../../../packages/core/src/report/html.ts'
import { isDirectEntry, stripEmbedFonts } from './strip-fonts.mjs'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const pluginDir = dirname(scriptDir)
const webSrc = fileURLToPath(new URL('../../web/src', import.meta.url))
const shellEntry = join(pluginDir, 'src/report-shell/main.ts')
const indexHtmlPath = join(webSrc, 'index.html')
const outFile = join(pluginDir, 'dist/report-shell.html')

const CSP_META = /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i
const ENTRY_SCRIPT = /<script\s+type="module"\s+src="\.\/main\.tsx"><\/script>/

async function buildReportShell() {
  const result = await build({
    configFile: false,
    root: webSrc,
    logLevel: 'warn',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [stripEmbedFonts(), solid(), tailwindcss()],
    resolve: {
      alias: {
        '@': webSrc,
      },
    },
    build: {
      write: false,
      emptyOutDir: false,
      minify: true,
      cssCodeSplit: false,
      rolldownOptions: {
        input: shellEntry,
        // Slow CI runners emit Rolldown's informational PLUGIN_TIMINGS hint, which is not a build defect.
        checks: { bundlerTimings: false },
        output: {
          format: 'es',
          codeSplitting: false,
        },
        onwarn(warning) {
          throw new Error(`build-report-shell: ${warning.message}`)
        },
      },
    },
  })

  const outputs = (Array.isArray(result) ? result : [result]).flatMap(entry => ('output' in entry ? entry.output : []))
  const chunks = outputs.filter(item => item.type === 'chunk')
  const cssAssets = outputs.filter(item => item.type === 'asset' && item.fileName.endsWith('.css'))
  const fontAssets = outputs.filter(item => item.type === 'asset' && /\.woff2?$/i.test(item.fileName))

  if (chunks.length !== 1) {
    throw new Error(`build-report-shell: expected 1 JS chunk, got ${chunks.length}`)
  }
  if (cssAssets.length !== 1) {
    throw new Error(`build-report-shell: expected 1 CSS asset, got ${cssAssets.length}`)
  }
  if (fontAssets.length > 0) {
    throw new Error(`build-report-shell: unexpected font assets (${fontAssets.map(a => a.fileName).join(', ')})`)
  }

  const rawCss =
    typeof cssAssets[0].source === 'string' ? cssAssets[0].source : Buffer.from(cssAssets[0].source).toString('utf8')
  const inlinedScript = scriptSafe(chunks[0].code)
  const inlinedCss = scriptSafe(rawCss)
  const scriptHash = createHash('sha256').update(inlinedScript, 'utf8').digest('base64')
  const csp = reportCspMeta(scriptHash)

  let html = await readFile(indexHtmlPath, 'utf8')
  if (!CSP_META.test(html) || !ENTRY_SCRIPT.test(html)) {
    throw new Error('build-report-shell: apps/web/src/index.html is missing the expected CSP meta or entry script')
  }
  // Replacer functions: `$` in the inlined code/styles must not be read as a replacement pattern.
  html = html
    .replace(/<base\b[^>]*>\s*/i, '')
    .replace(CSP_META, () => csp)
    .replace(/<\/head>/i, () => `    <style>${inlinedCss}</style>\n  </head>`)
    .replace(ENTRY_SCRIPT, () => `${REPORT_DATA_PLACEHOLDER}\n    <script type="module">${inlinedScript}</script>`)

  await mkdir(dirname(outFile), { recursive: true })
  await writeFile(outFile, html, 'utf8')
  return outFile
}

if (!isDirectEntry(import.meta.url)) {
  throw new Error('build-report-shell.mjs must be run directly as a Node script')
}

await buildReportShell()
