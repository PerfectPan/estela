import { type ComponentProps, Suspense, use, useLayoutEffect } from 'react'
import { Link, notFound } from '@tanstack/react-router'
import { Callout } from 'fumadocs-ui/components/callout'
import { DocsLayout } from 'fumadocs-ui/layouts/docs'
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page'
import { ThemeSwitch } from 'fumadocs-ui/layouts/shared/slots/theme-switch'
import defaultMdxComponents from 'fumadocs-ui/mdx'
import type { Locale } from '@/i18n/locale.ts'
import { GithubIcon } from '@/components/icons.tsx'
import { buttonVariants } from '@/components/ui/button.tsx'
import { REPOSITORY } from '@/content/links.ts'
import { useHashScroll } from '@/hooks/use-hash-scroll.ts'
import { useLanguage } from '@/hooks/use-language.ts'
import { DOCS_PENDING_CLASS } from '@/i18n/lang-preference.ts'
import { dictionaryOf } from '@/i18n/locale.ts'
import { LanguageSwitch, SiteLogo } from '@/landing/chrome.tsx'
import { cx } from '@/lib/cva.ts'
import { loadDoc } from './doc-loader.ts'
import { slugsFromSplat } from './docs-path.ts'
import { docs, source } from './source.ts'
import { useSettledDocsLocale } from './use-settled-docs-locale.ts'

const TOC_LIST = { thumbBox: false }
const BRAND_CLS = 'group/brand flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.01em]'
const TITLE_CLS = 'text-[2.25rem] leading-[1.15] font-semibold tracking-[-0.025em] text-balance'
const BODY_CLS = 'max-w-[72ch] text-[1.03rem] leading-[1.7] text-pretty'
const RETRY_CLS = buttonVariants({ variant: 'outline', className: 'ms-2 h-7 px-2.5 text-xs' })
const GH_BTN = buttonVariants({ variant: 'ghost', size: 'icon' })

const DocsBrand = ({ className }: ComponentProps<'a'>) => (
  <Link to="/" className={cx(BRAND_CLS, className)} activeOptions={{ exact: true }}>
    <SiteLogo />
    <span>Estela</span>
  </Link>
)

function DocsSidebarFooter() {
  const { lang } = useLanguage()
  const t = dictionaryOf(lang)
  return (
    <div className="flex items-center gap-1.5">
      <a href={REPOSITORY} aria-label={t.hero.source} rel="noopener" target="_blank" className={GH_BTN}>
        <GithubIcon />
      </a>
      <LanguageSwitch locale={lang} t={t} className="ms-auto" />
      <ThemeSwitch className="border-0 bg-transparent p-0" />
    </div>
  )
}

type ArticleProps = {
  path: string
  fallback: boolean
  lang: Locale
  targetLang: Locale
  loadError: boolean
  onRetry: () => void
}

function DocsArticle({ path, fallback, lang, targetLang, loadError, onRetry }: ArticleProps) {
  const page = docs.getPage(path)
  if (!page) {
    throw new Error(`unknown page: ${path}`)
  }
  const loaded = use(loadDoc(path))
  const MDX = loaded.body
  const [t, errDict] = [dictionaryOf(lang), dictionaryOf(targetLang)]
  useLayoutEffect(() => {
    if (lang === 'zh-CN') {
      document.documentElement.classList.remove(DOCS_PENDING_CLASS)
    }
  }, [path, lang])
  useHashScroll(path, lang)
  const tocOpts = { single: true, list: TOC_LIST }
  return (
    <DocsPage toc={loaded.toc} tableOfContent={tocOpts} tableOfContentPopover={{ list: TOC_LIST }}>
      <DocsTitle className={cx(TITLE_CLS, lang === 'zh-CN' && 'break-keep')}>{page.title}</DocsTitle>
      {page.description === undefined ? null : <DocsDescription>{page.description}</DocsDescription>}
      <DocsBody className={cx(BODY_CLS, lang === 'zh-CN' && '[line-break:strict]')}>
        {loadError ? (
          <Callout>
            <span>{errDict.docsSidebar.loadErrorNotice}</span>{' '}
            <button type="button" onClick={onRetry} className={RETRY_CLS}>
              {errDict.docsSidebar.retry}
            </button>
          </Callout>
        ) : null}
        {fallback ? <Callout>{t.docsSidebar.fallbackNotice}</Callout> : null}
        <MDX components={defaultMdxComponents} />
      </DocsBody>
    </DocsPage>
  )
}

export function DocsScreen({ splat }: { splat?: string }) {
  const { lang } = useLanguage()
  const slugs = slugsFromSplat(splat)
  const targetPage = source.getPage(slugs, lang)
  if (!targetPage) {
    throw notFound()
  }
  const { activeLang, loadError, retry } = useSettledDocsLocale({
    splatKey: slugs.join('/'),
    lang,
    targetPath: targetPage.path,
  })
  const page = source.getPage(slugs, activeLang)
  if (!page) {
    throw notFound()
  }
  const sidebar = { className: 'bg-fd-background border-e-fd-border/60', footer: <DocsSidebarFooter /> }
  const fallback = activeLang === 'zh-CN' && !page.path.endsWith('.zh-CN.md')
  return (
    // Tailwind needs DOCS_PENDING_CLASS spelled out here.
    <div data-docs="" className="in-[.estela-docs-pending]:invisible">
      <DocsLayout
        i18n={false}
        themeSwitch={{ enabled: false }}
        nav={{ title: DocsBrand, url: '/' }}
        tree={source.getPageTree(activeLang)}
        sidebar={sidebar}
      >
        <Suspense>
          <DocsArticle
            path={page.path}
            fallback={fallback}
            lang={activeLang}
            targetLang={lang}
            loadError={loadError}
            onRetry={retry}
          />
        </Suspense>
      </DocsLayout>
    </div>
  )
}
