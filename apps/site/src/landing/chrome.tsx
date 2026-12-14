import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link } from '@tanstack/react-router'
import { useTheme } from 'fumadocs-ui/provider/base'
import type { Dictionary } from '@/i18n/dictionary.en.ts'
import type { Locale } from '@/i18n/locale.ts'
import { CheckIcon, CopyIcon, GithubIcon, MoonIcon, SunIcon } from '@/components/icons.tsx'
import { Button, buttonVariants } from '@/components/ui/button.tsx'
import { CHANGELOG, INSTALL_COMMAND, NPM, REPOSITORY, SECURITY } from '@/content/links.ts'
import { useLanguage } from '@/hooks/use-language.ts'
import { LOCALES } from '@/i18n/locale.ts'
import { cx } from '@/lib/cva.ts'

const noop = () => () => {}
const LANG_BTN =
  'cursor-pointer rounded-[5px] px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground aria-pressed:shadow-[0_0_0_1px_var(--input)]'
const CMD_BOX =
  'flex h-12 w-full max-w-[420px] items-center rounded-lg border border-input bg-muted pr-1.5 pl-4 font-mono text-[14px] shadow-[0_1px_0_0_color-mix(in_srgb,var(--foreground)_4%,transparent)_inset]'
const HEADER_CLS =
  'sticky top-0 z-40 border-b border-border/70 bg-background/75 backdrop-blur-md supports-[backdrop-filter]:bg-background/60'
const LOGO_PTS = [
  [3, 17],
  [8.5, 9],
  [13, 14],
] as const

export function SiteLogo({ size = 22 }: { size?: number }) {
  const pathProps = {
    stroke: 'var(--foreground)',
    strokeWidth: '1.8',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  } as const
  const dotProps = { r: '2', fill: 'var(--background)', stroke: 'var(--foreground)', strokeWidth: '1.6' } as const
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M3 17 L8.5 9 L13 14 L21 5" {...pathProps} />
      {LOGO_PTS.map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} {...dotProps} />
      ))}
      <circle cx="21" cy="5" r="2.2" fill="var(--kind-request)" />
    </svg>
  )
}

export function LanguageSwitch({ locale, t, className }: { locale: Locale; t: Dictionary; className?: string }) {
  const { setLang } = useLanguage()
  return (
    <nav
      aria-label={t.nav.language}
      className={cx('flex rounded-md border border-border bg-secondary p-0.5', className)}
    >
      {LOCALES.map(e => {
        const selected = e.locale === locale
        const onClick = () => {
          if (!selected) {
            setLang(e.locale)
          }
        }
        return (
          <button
            key={e.locale}
            type="button"
            lang={e.locale}
            aria-pressed={selected}
            onClick={onClick}
            className={LANG_BTN}
          >
            {e.label}
          </button>
        )
      })}
    </nav>
  )
}

function ThemeToggle({ t }: { t: Dictionary }) {
  const { resolvedTheme, setTheme } = useTheme()
  const mounted = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  )
  const isDark = mounted && resolvedTheme === 'dark'
  const label = isDark ? t.nav.themeToLight : t.nav.themeToDark
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => setTheme(isDark ? 'light' : 'dark')}
      aria-label={label}
      title={label}
    >
      {isDark ? <SunIcon /> : <MoonIcon />}
    </Button>
  )
}

type HeadingProps = { id: string; eyebrow: string; title: string; lead?: string }
export const SectionHeading = ({ id, eyebrow, title, lead }: HeadingProps) => (
  <div className="max-w-[760px]">
    <p className="eyebrow mb-4">{eyebrow}</p>
    <h2 id={id} className="section-title">
      {title}
    </h2>
    {lead ? <p className="mt-5 max-w-[640px] text-[16px] leading-relaxed text-muted-foreground">{lead}</p> : null}
  </div>
)

export function InstallCommand({ t }: { t: Dictionary }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timerRef.current), [])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(INSTALL_COMMAND)
    } catch {
      return
    }
    setCopied(true)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), 1800)
  }
  return (
    <div className={CMD_BOX}>
      <span className="mr-3 text-subtle select-none" aria-hidden="true">
        $
      </span>
      <code className="flex-1 truncate select-all">{INSTALL_COMMAND}</code>
      <Button variant="ghost" size="icon" className="size-9" onClick={copy} aria-label={t.hero.copy}>
        {copied ? <CheckIcon className="text-kind-user" /> : <CopyIcon />}
      </Button>
      <span className="sr-only" role="status">
        {copied ? t.hero.copied : ''}
      </span>
    </div>
  )
}

export function SiteHeader({ locale, t }: { locale: Locale; t: Dictionary }) {
  const anchors = [
    ['#features', t.nav.features],
    ['#demo', t.nav.demo],
    ['#agents', t.nav.agents],
    ['#privacy', t.nav.privacy],
  ] as const
  const skipCls = 'sr-only rounded-md bg-muted px-3 py-2 focus:not-sr-only focus:absolute focus:top-2 focus:left-2'
  const navCls = 'rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground'
  const ghCls = buttonVariants({ variant: 'ghost', className: 'hidden sm:inline-flex' })
  return (
    <header className={HEADER_CLS}>
      <a href="#main" className={skipCls}>
        {t.nav.skip}
      </a>
      <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-6 px-5 md:px-8">
        <a href="#top" className="flex items-center gap-2.5 text-[17px] font-semibold tracking-[-0.01em]">
          <SiteLogo />
          Estela
        </a>
        <nav aria-label={t.nav.label} className="hidden items-center gap-1 lg:flex">
          {anchors.map(([href, label]) => (
            <a key={href} href={href} className={navCls}>
              {label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Link to="/docs/$/" params={{ _splat: 'guide' }} className={buttonVariants({ variant: 'ghost' })}>
            {t.nav.docs}
          </Link>
          <a href={REPOSITORY} className={ghCls} rel="noopener">
            <GithubIcon />
            GitHub
          </a>
          <LanguageSwitch locale={locale} t={t} />
          <ThemeToggle t={t} />
        </div>
      </div>
    </header>
  )
}

export function SiteFooter({ t }: { t: Dictionary }) {
  const links = [
    [REPOSITORY, 'GitHub'],
    [NPM, 'npm'],
    [CHANGELOG, t.footer.changelog],
    [SECURITY, t.footer.security],
  ] as const
  const footCls =
    'mx-auto flex max-w-[1240px] flex-col gap-6 px-5 py-10 md:flex-row md:items-center md:justify-between md:px-8'
  return (
    <footer className="border-t border-border bg-secondary">
      <div className={footCls}>
        <div className="flex flex-col gap-2">
          <span className="flex items-center gap-2.5 font-semibold">
            <SiteLogo size={18} />
            Estela
            <span className="font-mono text-[12px] font-normal text-muted-foreground">· {t.footer.license}</span>
          </span>
          <span className="text-[13px] text-muted-foreground italic">{t.footer.wake}</span>
        </div>
        <nav aria-label={t.nav.footer} className="flex flex-wrap gap-x-5 gap-y-2 text-[14px] text-muted-foreground">
          {links.map(([href, label]) => (
            <a key={label} href={href} rel="noopener" className="transition-colors hover:text-foreground">
              {label}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  )
}
