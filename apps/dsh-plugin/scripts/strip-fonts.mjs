import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const FONTSOURCE_IMPORT = /^\s*@import\s+["']@fontsource\/[^"']+["']\s*;\s*$/gm

/**
 * Strips `@fontsource/*` imports from `apps/web/src/styles.css` so plugin web builds inject no
 * `@font-face` rules and ship no webfont files.
 */
export function stripEmbedFonts() {
  return {
    name: 'estela-dsh-embed-no-fonts',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?', 1)[0]?.replaceAll('\\', '/')
      if (file?.endsWith('/styles.css')) {
        return code.replace(FONTSOURCE_IMPORT, '')
      }
      return undefined
    },
  }
}

export function isDirectEntry(metaUrl) {
  const invoked = process.argv[1]
  if (!invoked) {
    return false
  }
  return realpathSync(fileURLToPath(metaUrl)) === realpathSync(resolve(invoked))
}
