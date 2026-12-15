#!/usr/bin/env node
// Tracked-file conventions: kebab-case paths and <= 500 lines per production code file.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import process from 'node:process'

const MAX_LINES = 500
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const FIXED_NAMES = new Set(
  'AGENTS.md CHANGELOG.json CHANGELOG.md CLAUDE.md CONTRIBUTING.md LICENSE README.md README.zh-CN.md SECURITY.md SKILL.md'.split(
    ' ',
  ),
)
const SKIP_NAME =
  /^(?:\.github\/(?:ISSUE_TEMPLATE\/|pull_request_template\.md$)|\.gitlab\/merge_request_templates\/|fixtures\/)/
const LOCALE_SUFFIX = /^[a-z]{2}-[A-Z]{2}$/
const CODE = /^(?:apps|packages|scripts)\/.*\.(?:[cm]?[jt]sx?|css)$/
const SKIP_LINES = /(?:(?:^|\/)(?:fixtures|test)\/|\.(?:test|spec|smoke|e2e)\.[cm]?[jt]sx?$|^apps\/e2e\/)/

function checkName(path, problems) {
  if (SKIP_NAME.test(path)) {
    return
  }
  const parts = path.split('/')
  parts.forEach((part, i) => {
    const isFile = i === parts.length - 1
    if (isFile && FIXED_NAMES.has(part)) {
      return
    }
    const bare = part.startsWith('.') ? part.slice(1) : part
    if (!isFile) {
      if (!KEBAB.test(bare)) {
        problems.add(`directory "${part}" in ${path} is not kebab-case`)
      }
      return
    }
    const [stem, ...suffixes] = bare.split('.')
    if (!KEBAB.test(stem) || suffixes.slice(0, -1).some(s => !KEBAB.test(s) && !LOCALE_SUFFIX.test(s))) {
      problems.add(`file "${part}" in ${path} is not kebab-case`)
    }
  })
}

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(p => p.length > 0 && existsSync(p))
const problems = new Set()
for (const path of files) {
  checkName(path, problems)
  if (CODE.test(path) && !SKIP_LINES.test(path)) {
    const text = readFileSync(path, 'utf8')
    const lines = text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
    if (lines > MAX_LINES) {
      problems.add(`${path} has ${lines} lines; the limit for code is ${MAX_LINES}`)
    }
  }
}
if (problems.size) {
  console.error('check-conventions: failed')
  ;[...problems].toSorted((a, b) => a.localeCompare(b)).forEach(p => console.error(`  - ${p}`))
  process.exit(1)
}
console.log(`check-conventions: ok (${files.length} files)`)
