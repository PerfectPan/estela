# Development

Audience: someone running or testing the viewer locally.

## Setup

```bash
gh extension install PerfectPan/gh-repo-checks
./scripts/install-git-hooks.sh
pnpm install
```

Use Node.js `^26.13.1` (26.13.1 or later within 26.x): the root `package.json` checks this development runtime range. The built CLI runs on Node.js 24 or later and exits before loading when Node is older.

## Checks

```bash
gh repo-checks repository
node scripts/check-doc-translations.mjs
node scripts/check-conventions.mjs
node scripts/check-layers.mjs
node scripts/check-browser-bundle.mjs
node scripts/check-release-intent.mjs
node scripts/format.mjs --check
node scripts/lint-scripts.mjs
pnpm lint
pnpm test
pnpm typecheck
pnpm --filter @rivus/estela-kernel run duplicates
pnpm --filter @rivus/estela-kernel run knip
pnpm --filter @rivus/estela-kernel run knip:production
pnpm build
node scripts/check-budgets.mjs
```

### Performance and size budgets

`node scripts/check-budgets.mjs` runs after `pnpm build` and uses `apps/cli/dist` and `apps/dsh-plugin/dist`. It generates its data into a temp directory and deletes it (`ESTELA_BUDGETS_KEEP=1` keeps it); nothing generated is committed. It measures:

- First rows: a synthetic home with 2,500 Claude Code and 2,500 Codex sessions (about 190 MB, `scripts/budgets/synthetic-home.mjs`). The clock runs from spawning `dist/bin.mjs` to the first `list-sessions({})` response that holds every session, called through DevFrame's own client as the session browser does. The server listens only after the catalog has rows, so this is the moment the browser can show them. Cold has no index; warm reuses the index the cold run wrote after every summary finished, and fails unless the CLI reports that its rows came from the index.
- Large session: a 100 MB Codex rollout from `packages/server/test/support/large-session.ts` (the S12 generator), given on the command line; the clock runs to the `get-trace-view` response, and peak RSS is the CLI process's `maxRSS`.
- Sizes: the web bundle's JS and CSS raw and gzip, `dist/cli.mjs`, the CLI `pnpm pack` tarball, the dsh plugin's `dist/client.js` (raw and gzip), `dist/report-shell.html` (raw and gzip), `dist/host.mjs`, and `pnpm pack` tarball, and the dim plugin's `dist/ui/panel.js` (raw and gzip), `dist/report-shell.html` (raw and gzip), `dist/host.mjs`, and `pnpm pack` tarball.

It prints a measured-vs-budget table, appends it to `$GITHUB_STEP_SUMMARY` when set, and exits 1 when an enforced budget is exceeded. The budgets, which ones are enforced, and the reason for each number live in `scripts/budgets/budgets.mjs`. A PR that grows a size past its budget raises the number there in the same PR, with the new measurement in the reason and in its Validation section.

## Run the UI

```bash
cd apps/cli
pnpm run dev
```

The CLI opens the browser with the one-time code, or open the `#devframe_otp=` link printed in the terminal.

With no path the app opens the session browser over every registered agent. A positional path (or `ESTELA_PATH`) is loaded before the server listens and opens `#/s/<traceId>`. `--pick` lists the sessions in the terminal. `build` defaults to `fixtures/demo.trace.json`; `mcp` without a path serves every session.

`fixtures/demo.trace.json` is generated: an invented Claude Code session on a small book catalog API (five turns, 34 main requests with cache token counts, a `/compact`, two subagent lanes, three failed tool calls, hooks, and prompt snapshots), written by `packages/server/test/support/demo-session.ts` and read through the kit into canonical JSON. `demo-trace.test.ts` fails when the committed file and the generator disagree, for example after a kit upgrade; regenerate it with:

```bash
node packages/server/test/support/demo-trace.ts fixtures/demo.trace.json
```

For demos and screenshots, `apps/e2e/src/demo/demo-home.ts <dir>` builds a home with that session plus eight small ones from Claude Code, Codex, Gemini CLI, and Grok on three invented projects. `apps/e2e/src/demo/record-demo.ts` builds that home, starts `apps/cli/dist/bin.mjs` on it (run `pnpm build` first), and writes the README and showcase screenshots and the walkthrough video (MP4, WebM, and a short looping WebP and GIF) to `--out` (default `/tmp/estela-media`). It needs ffmpeg, `cwebp`, and `img2webp` on `PATH`; `--help` lists the outputs.

`build <path> --out-dir <dir>` writes the report as one `<dir>/index.html`; open it straight from disk. "Export report" in the workspace writes the same into a new `estela-report-<traceId>-<time>/` directory under the server's working directory and shows the path.

The session index lives at `$XDG_CACHE_HOME/rivus-estela/index.sqlite`, or `~/.cache/rivus-estela/index.sqlite` when `XDG_CACHE_HOME` is unset. It is a cache: delete it at any time. `--no-index` runs without reading or writing it (session browser search then covers titles and first prompts only). Point `HOME` at a directory with fixture sessions to run against synthetic data:

```bash
HOME=/tmp/estela-home node apps/cli/bin.mjs --no-auth --no-open
```

## Bundle and tarball

`pnpm --filter '@rivus/estela...' run build` builds `apps/cli` with `vp pack` (the `pack` blocks of `apps/cli/vite.config.ts`):

- `dist/bin.mjs` is the package `bin`, built from `apps/cli/bin.mjs`. It checks the Node.js version and drops the `node:sqlite` ExperimentalWarning, then imports `dist/cli.mjs` (from source, the same file imports `src/main.ts`).
- `dist/cli.mjs` bundles the shell, every `@rivus/*` workspace package, `@clack/prompts`, and `@bomb.sh/router`. `devframe` and `@devframes/agentic` stay external as the package's only runtime dependencies. `@devframes/agentic` declares an exact `devframe` peer dependency, so the two stay pinned to the same version.
- `dist/web/` is a copy of `apps/web/dist`, and `dist/fixtures/demo.trace.json` is the default session for `build` and the exports. `apps/cli/src/server.ts` picks these locations (`webDistDir`, `demoFixturePath`) when the pack config defines `ESTELA_BUNDLE`; run from source (`node bin.mjs`), it uses `apps/web/dist` and `fixtures/` in the workspace.
- `dist/THIRD-PARTY-NOTICES.txt` holds the license texts of the npm packages bundled into `cli.mjs` and of those the web build is made from, Vite and Rolldown included through vite-plus-core; the CLI section lists Rolldown too, for the runtime helpers in `cli.mjs` and `bin.mjs` (`scripts/third-party-notices.mjs`, a Rolldown plugin).
- `skills/estela/SKILL.md` is copied from the repository root (`../../skills/estela/SKILL.md`) into the package root (`apps/cli/skills/`, gitignored) so the tarball matches pnpm 12.11+'s Agent Skills layout.

```bash
pnpm --filter '@rivus/estela...' run build
cd apps/cli
node dist/bin.mjs --help          # the bundle, from the workspace
pnpm pack --pack-destination /tmp  # the tarball; `files` ships dist (with THIRD-PARTY-NOTICES.txt), skills, README.md, LICENSE, CHANGELOG.md once versioned
```

`pnpm --filter '@rivus/dsh-estela...' run build` builds the DeepSeek Harness plugin into `apps/dsh-plugin/dist/host.mjs` (`vp pack`), `dist/client.js` (`apps/dsh-plugin/scripts/build-client.mjs`), and `dist/THIRD-PARTY-NOTICES.txt`; `pnpm --filter @rivus/dsh-estela pack` packs those files along with `cordis.patch.yml` (required for dsh activation) and `assets/icon.png`.

`pnpm --filter '@rivus/dim-estela...' run build` builds the Dim plugin into `apps/dim-plugin/dist/host.mjs` (`vp pack`), `dist/ui/panel.js`, `dist/ui/icon.png`, and `dist/report-shell.html` (`apps/dim-plugin/scripts/build-ui.mjs`), and `dist/THIRD-PARTY-NOTICES.txt` with zero runtime dependencies.

`pnpm pack` rewrites the `workspace:` and `catalog:` specifiers in the manifest into real versions. `npm pack` leaves them in, and the `catalog:` protocol makes the tarball uninstallable by npm.

Never publish from a local checkout. Use the manual Publish workflow's default dry run to build and test a release tarball before uploading it to npm ([`CONTRIBUTING.md`](../../CONTRIBUTING.md#publishing-to-npm)).

## Acceptance scenarios

Test titles and comments use these IDs, so a test name says which behavior it checks. `smoke` is `test:smoke` and `e2e` is `test:e2e`, both on the installed tarball. The behavior itself is described for users in the [guide](../guide/README.md).

| ID | Behavior | Suite |
|---|---|---|
| S1 | With Claude Code, Codex, and Grok sessions in their default locations, the opened URL lists sessions from all three, with a count per agent | e2e |
| S2 | `estela <path>` opens that session's workspace | smoke, e2e |
| S3 | An agent whose home is missing (no `~/.codex`) shows 0 sessions and the checked path; the other agents load | e2e |
| S4 | A file in an unknown format generation is listed as "could not read"; its workspace shows agent, file, and line | e2e |
| S5 | Request bars rise to a dashed compaction rule labeled with the tokens before and after, and are lower after it | e2e |
| S6 | A timeline brush, dragged or moved with the arrow keys on a focused handle, filters the ledger and states the range and event count | e2e |
| S7 | Model saw at the first request after a compaction: slots with the recorded token counts, system prompt and tools only when a prompt snapshot records them at or before that request, and the removed events | e2e |
| S8 | A 10,000-event trace scrolls with fewer than 100 rendered rows and no long task over 200 ms | e2e |
| S9 | An exported report opens from `file://` without a server, in the export language, and contains no home path | e2e |
| S10 | `mcp` lists its tools, `reconstruct` returns the visible ids, unavailable slots, and completeness, and stdout carries only protocol | `apps/cli/test/cli-smoke.test.ts` |
| S11 | The theme follows the system color scheme; a manual switch survives a reload | e2e |
| S12 | A 350 MB Codex file opens after load progress, at most 12 MB reaches the browser before a selection, and a shortened output loads in full when selected | e2e, `packages/kernel/src/trace/view.test.ts` (the 12 MB view budget) |
| S13 | On Node.js 22 the CLI prints one line naming Node.js 24 and exits 1 | smoke |
| S14 | A `zh-CN` browser gets Chinese labels and date formats with session content unchanged; a switch to English survives a reload | e2e |
| S15 | `build` piped to a file writes plain lines with no escape sequences and no home path | smoke |
| S16 | `--pick` in a terminal: typing part of a title and pressing Enter opens that session | smoke |
| S17 | `mcp` without a path lists ten tools with named input properties and walks list, summary, turns, requests, events, reconstruct, diff-context, cost, and get-event to a failed tool result ([MCP tools](../guide/mcp.md)) | smoke, `packages/server/test/agent-tools.test.ts` |
| S18 | MCP tool results on a hostile session hold no home path and no unsafe id as written (`@e0` instead), with `ESTELA_REDACT=0` | smoke, `packages/server/test/agent-tools.test.ts` |
| S19 | `mcp --no-index` serves the catalog (list and search) without creating, reading, or writing the session index | smoke (`mcp.smoke.ts`), `apps/cli/test/cli-smoke.test.ts` |

Context diff (the Compare tab; [workspace guide](../guide/workspace.md#compare)):

| ID | Behavior | Evidence |
|---|---|---|
| CD-S1 | Across a compaction (pre 3.5k, post 400), the first request after it is compared with the last request before it: input tokens `3k → 600` and `−2.4k`, one compaction row `3.5k → 400`, the compaction summary among the entered events, and as many events hidden by compaction as Model saw lists as dropped | `session-comparison.e2e.ts`, `packages/kernel/src/context/reconstruct.test.ts` |
| CD-S2 | The last request compares with the previous one by default (no compaction, no hidden events); "Before the last compaction" picks the last request before it and shows one compaction row | `session-comparison.e2e.ts`, `apps/web/test/workspace-model.test.ts` |
| CD-S3 | Shift-click on another main-lane request bar makes it the target, draws it with a dashed ring, and keeps the selection | `session-comparison.e2e.ts` |
| CD-S4 | A slot the log does not record is hatched and `unavailable` with no change listed; without both input-token counts no difference is shown | `session-comparison.e2e.ts`, `context/reconstruct.test.ts` |
| CD-S5 | With prompt snapshots, the same recorded system prompt is "same" on the full and the view trace; tool names added and removed are listed, or "not recorded" when a definition has no name; tools first recorded after the earlier request are `unavailable` | `session-comparison.e2e.ts`, `context/reconstruct.test.ts` |
| CD-S6 | A request diffed with itself: nothing entered, left, or hidden, and an input-token delta of 0 when recorded | `context/reconstruct.test.ts` |
| CD-S7 | In a report opened from `file://`, Compare gives the same diff, and switching to Chinese translates every label | `session-comparison.e2e.ts` |
| CD-S8 | On a subagent lane the diff covers only that lane; the picker never offers another lane's request, and the kernel rejects a cross-lane pair with `different-lanes` | `context/reconstruct.test.ts`, `workspace-model.test.ts` |
| CD-S9 | With a non-request selected, or no other request on its lane, the tab says so in one line | `workspace-model.test.ts` |

ATIF export ([export formats](../reference/export-formats.md)):

| ID | Behavior | Evidence |
|---|---|---|
| A1 | `fixtures/demo.trace.json` exports to ATIF that passes Harbor's validator; the compaction is a system step with `extra.context_management`, the events it hid produce no step, and steps kept from before it carry `is_copied_context: true` | `packages/kernel/test/export.test.ts`, `apps/cli/src/export/write-export.test.ts`, `node scripts/validate-exports.mjs` |
| A2 | Every registered agent's conformance fixtures export to ATIF that passes Harbor's validator | `write-export.test.ts` (structural check in CI), `node scripts/validate-exports.mjs` (Harbor, manual) |

dsh plugin (`@rivus/dsh-estela`):

| ID | Behavior | Evidence |
|---|---|---|
| DSH-1 | Installing `@rivus/dsh-estela` into dsh's `web` profile adds an `Estela` View tab beside `Chat` and `Trajectory` on a started session | `apps/dsh-plugin/test/dsh.smoke.ts` |
| DSH-2 | Selecting the `Estela` tab shows header, timeline, virtualized ledger, inspector (`Input`, `Output`, `Model saw`, `Compare`, `Raw`), and "Export report" sized above the composer | `dsh.smoke.ts`, `apps/e2e/src/e2e/embed.e2e.ts` |
| DSH-3 | A blank session shows no View tabs and no `/estela` slash command | `dsh.smoke.ts` |
| DSH-4 | A started session with no log on disk yet shows "This session has no log on disk yet." and no error details | `apps/dsh-plugin/test/host.test.ts`, `apps/web/src/embed/estela-workspace.test.ts` |
| DSH-5 | Unreadable or unknown-generation logs show "Could not open this session" with no session-browser link; unknown format generation also shows the unknown-format hint and GitHub issue link | `apps/dsh-plugin/test/host.test.ts`, `apps/web/src/embed/estela-workspace.test.ts` |
| DSH-6 | A transport or render failure stays inside the View with "Try again" while other dsh Views keep working, and recovers without remounting | `dsh.smoke.ts`, `apps/e2e/src/e2e/embed.e2e.ts`, `apps/web/src/embed/estela-workspace.test.ts` |
| DSH-7 | Large sessions load off dsh's event loop with virtualized rows while extra latency on dsh's own `POST /api/session/list` stays under 250 ms | `dsh.smoke.ts`, `apps/dsh-plugin/test/worker.test.ts`, `apps/e2e/src/e2e/embed.e2e.ts`, `apps/web/src/embed/estela-workspace.test.ts` |
| DSH-8 | Views over the 12 MB budget shorten long strings and load full event text on selection | `dsh.smoke.ts` (25 MB generated dsh log via `seedLargeSession` in `apps/dsh-plugin/test/seed-session.mjs`: capped `<= 12 MB` `trace/view` response, full `trace/event` reload over `/estela`, and rendered `[data-testid="view-notice"]` banner inside dsh), `packages/kernel/src/trace/view.test.ts`, `apps/e2e/src/e2e/scale.e2e.ts` (clicking a shortened row in the shared workspace UI) |
| DSH-9 | Live follow binds `ctx.sessions` without idle polling, streams real multi-step `session/prompt` turns and durable `session/rename` updates into the View with pinned auto-tail, catches up via worker `TraceViewAppend` deltas without reloading, and stale snapshots auto-reopen without mixing states | `dsh.smoke.ts`, `apps/dsh-plugin/test/client.test.ts`, `apps/dsh-plugin/test/host.test.ts`, `apps/dsh-plugin/test/worker.test.ts`, `apps/web/src/embed/estela-workspace.test.ts` |
| DSH-10 | Default redaction replaces the home path and secrets; `ESTELA_REDACT=0` disables redaction | `dsh.smoke.ts`, `apps/dsh-plugin/test/host.test.ts` |
| DSH-11 | Theme and language follow dsh (`ctx.theme` / `ctx.locale`) without writing `document.documentElement` | `dsh.smoke.ts`, `apps/dsh-plugin/test/client.test.ts`, `apps/e2e/src/e2e/embed.e2e.ts`, `apps/web/src/embed/estela-workspace.test.ts` |
| DSH-12 | Removing `@rivus/dsh-estela` while `dsh web` runs removes the tab, returns 405 on `/estela`, leaves listening sockets unchanged, and cleans the profile's `package.json` and `node_modules` | `dsh.smoke.ts` |
| DSH-13 | An incompatible `engines.dsh` tarball is refused with exit 1, and a pre-installed incompatible copy is disabled at startup without showing the tab | `dsh.smoke.ts`, `apps/dsh-plugin/test/package-artifacts.test.ts` |
| DSH-14 | `/estela` enforces dsh admission (401 without cookie, 403 on cross-origin) and refuses non-owner peers | `dsh.smoke.ts`, `apps/dsh-plugin/test/host.test.ts` |

## CLI smoke on the installed tarball

`apps/e2e` (`@rivus/estela-e2e`, private) runs `pnpm pack` in `apps/cli`, installs the tarball into an empty temp directory, builds a synthetic `HOME` (also set as `USERPROFILE`, which Windows reads) from `fixtures/sessions/<agent>/conformance`, and puts a fake `open` / `xdg-open` first on `PATH` that records the URL instead of starting a browser. Windows has no such stand-in, because DevFrame opens the browser there through `cmd /c start`; the tests that check the opened URL pass `--no-open` on Windows and check the printed URL only. It covers `--help` (through `npx`), S2, S15, and S16 (`cli.smoke.ts`; S16 in a pseudo-terminal through `node-pty`, pinned to `1.2.0-beta.18` because 1.1.0 ships no Linux prebuilds), S17 through S19 (`mcp.smoke.ts`), and S13 (Node.js 22 through `npx -y node@22`). It is not part of `pnpm test`, because it packs and installs. Setup first runs `pnpm --filter '@rivus/estela...' run build`, so the tarball never holds a stale bundle.

```bash
cd apps/e2e
pnpm run test:smoke
```

`TMPDIR` chooses where the temp directory goes. `ESTELA_SMOKE_KEEP=1` keeps it after the run. `ESTELA_SMOKE_NODE=<path to a node binary>` runs the installed CLI with that Node.js while the tests run on the workspace's. The install step needs the npm registry. The CLI runs with npm's update notifier, fund, and audit messages off, so its output is only its own.

## Browser end-to-end on the installed tarball

`test:e2e` in `apps/e2e` is the Playwright suite for the browser scenarios, Chromium only, against the same installed tarball. Its global setup (`src/e2e/global-setup.ts`) builds `@rivus/estela`, packs and installs it, builds synthetic homes from the agent fixtures (one with all three agents and an unreadable Claude Code file, one without `~/.codex`), and adds the fake opener. Each test starts its own server with `--port 0`, a fresh cache, and its own working directory, and stops it afterwards. Every test fails on a console error or a page error.

The test titles name the [scenarios](#acceptance-scenarios) they check, and each test file groups one area: the session browser and content search, the workspace, bottlenecks, session comparison, live follow, the report, the embed element, security, and scale.

```bash
cd apps/e2e
npx playwright install chromium                                   # once; CI adds --with-deps
pnpm run test:e2e
ESTELA_E2E_CHANNEL=chrome pnpm run test:e2e   # use the installed Google Chrome instead
```

The [Find in session](../guide/workspace.md#find-in-session) cases cover jumps in the live workspace, an offline report and a Shadow DOM embed, plus an append during live follow. The 10,000-event case checks that dense matches share a bounded SVG path and that request bars, compactions and the range brush still work.

S8 runs `scripts/generate-trace.mjs` and S12 runs `packages/server/test/support/large-session.ts` by path, both into the run's temp directory, and delete the output; nothing generated is committed. `ESTELA_E2E_S12_BYTES` changes the S12 size for a quick local try; the default, and the value CI uses, is 350 MiB (367,001,600 bytes). `ESTELA_E2E_KEEP=1` keeps the temp directory. With `CI` set, the suite also writes an HTML report to `apps/e2e/playwright-report/`, which the CI job uploads when a test fails.

## dsh plugin smoke test

`apps/dsh-plugin/test/dsh.smoke.ts` packs `@rivus/dsh-estela`, installs the pinned `@deepseek-ai/dsh` release (`DSH_VERSION` in `apps/dsh-plugin/src/contract/channel.ts`) into a temporary npm prefix, runs `dsh web` on loopback with an isolated `DSH_HOME`, fake `HOME` (no external model key, no access to `~/.dsh`), and a local loopback mock Anthropic Messages SSE server (`startMockAnthropicServer` in `apps/dsh-plugin/test/dsh-harness.ts`) for DSH-9's live streaming prompt turn. `apps/dsh-plugin/test/seed-session.mjs` seeds a v4 zstd session (`seedSession`) and a 25 MB one (`seedLargeSession`). It drives the browser with Playwright through DSH-1, DSH-2, DSH-3, DSH-6, DSH-7, DSH-8, DSH-9, DSH-10, DSH-11, DSH-12, DSH-13, and DSH-14. It is not part of `pnpm test`.

```bash
cd apps/dsh-plugin
pnpm run test:smoke
```

`ESTELA_DSH_VERSION` overrides the installed dsh version (for example `ESTELA_DSH_VERSION=latest`). `ESTELA_E2E_CHANNEL=chrome` uses an installed Google Chrome locally instead of Playwright's downloaded Chromium. `ESTELA_SMOKE_KEEP=1` keeps the temporary directory after the run. The weekly `schedule` run (and `workflow_dispatch`) uses dsh's `latest` tag. When it turns red, check which step failed first; once you confirm a newer dsh release broke compatibility (rather than a dependency, Chromium, or runner failure), update `apps/dsh-plugin`, keep `DSH_VERSION` and `engines.dsh` aligned (`apps/dsh-plugin/test/package-artifacts.test.ts` pins the lower bound), and ship a new plugin release (narrowing `engines.dsh` is a minor release while on 0.x).

## Check in a real browser

Before a UI change is done, check it in a real browser with the dev server on a synthetic `HOME`. The web app is served from `apps/web/dist`, so rebuild it after a UI change:

```bash
pnpm --filter @rivus/estela-web run build
```

### Synthetic home and generated traces

Build a home from the agent fixtures (no real session content):

```bash
H="$TMPDIR/estela-home"; rm -rf "$H"
mkdir -p "$H/.claude/projects" "$H/.codex/sessions/2026/09/25" "$H/.grok/sessions"
for f in plain compaction subagent; do
  mkdir -p "$H/.claude/projects/app-$f"
  cp -R fixtures/sessions/claude-code/conformance/$f/* "$H/.claude/projects/app-$f/"
done
mkdir -p "$H/.claude/projects/app-bad"
cp fixtures/sessions/claude-code/unknown-generation/session.jsonl "$H/.claude/projects/app-bad/"
for f in plain compaction token-count subagent; do
  cp fixtures/sessions/codex/conformance/rollout-$f.jsonl "$H/.codex/sessions/2026/09/25/"
done
for f in plain compaction subagent; do
  cp -R fixtures/sessions/grok/conformance/$f "$H/.grok/sessions/grok-$f"
done
```

`scripts/generate-trace.mjs` writes a synthetic canonical trace shaped like a Claude Code session (turns, growing input tokens, tool calls, failures, long outputs, hook runs, two subagent lanes, compactions). Open it by path:

```bash
node scripts/generate-trace.mjs --events 640 --name design.trace.json   # about the size of the design mockup
node scripts/generate-trace.mjs --events 10000 --name s8.trace.json      # S8
HOME="$H" XDG_CACHE_HOME="$TMPDIR/estela-cache" \
  node apps/cli/bin.mjs "$TMPDIR/estela-generated/design.trace.json" --no-auth --no-open --port 7461
```

For S12, write the 350 MB Codex-format file into a second home and open it from the session list, so the browser sees the load progress:

```bash
mkdir -p "$TMPDIR/estela-big/.codex/sessions/2026/09/25"
node -e "import('./packages/server/test/support/large-session.ts').then(m => m.writeLargeCodexSession(process.argv[1], { targetBytes: 350e6 }))" \
  "$TMPDIR/estela-big/.codex/sessions/2026/09/25"
HOME="$TMPDIR/estela-big" XDG_CACHE_HOME="$TMPDIR/estela-cache-big" node apps/cli/bin.mjs --no-auth --no-open --port 7464
```

Delete the generated files when done.

### Driving the browser

`chrome-devtools-mcp` starts its own headless Chrome; always pass the two opt-out flags, because by default it sends usage statistics to Google and may send trace URLs to the CrUX API:

```bash
npx -y chrome-devtools-mcp@1.10.1 --headless --isolated --no-usage-statistics --no-performance-crux
```

Drive it over stdio from an MCP client. Useful tools: `new_page`, `emulate` (`viewport: 1440x900x1`, `colorScheme`), `take_screenshot`, `evaluate_script`, `list_console_messages`, `performance_start_trace`. Add `--chromeArg=--lang=zh-CN --chromeArg=--accept-lang=zh-CN` for the Chinese UI. Playwright (`playwright-core` with `channel: 'chrome'`, installed in a scratch directory outside the repository) works too; set `viewport`, `colorScheme`, and `locale` on the context.

What to check for a workspace change:

- Screenshots at 1440 × 900 of `#/s/<traceId>` in dark and light, English and `zh-CN`, next to `docs/design/session-workspace-{dark,light}.html` at the same size. List every visible difference.
- S5: on the Claude Code compaction fixture, the timeline has one `[data-marker=compaction]` whose `data-label` is `compacted  1k → 100`.
- S6: drag on `[data-testid=timeline-plot]`; `[data-testid=timeline-range]` states the range and the event count. Focus `[data-testid=brush-from]` and press the arrow keys (Shift for 10 % steps); `aria-valuenow` changes.
- S7: select the request after the compaction and open "Model saw": on a session without prompt snapshots `[data-slot=system]` and `[data-slot=tools]` have `data-status="unavailable"`; on one with snapshots (Claude Code, seen from 2.1.268) they have `data-status="present"`, and each row's `[data-testid=slot-source]` selects the snapshot. At request #1 of the snapshot session, tools are `unavailable` with the "only after this event" note. `[data-testid=dropped]` lists the removed events.
- S8: on the 10,000-event trace, scroll `[data-testid=ledger]` to the bottom while counting `[role=option]` elements (under 100) and collecting `PerformanceObserver` `longtask` entries (none over 200 ms). Record a performance trace of the scroll.
- S12: the loading panel shows bytes read of the file size; after the load a `[data-testid=shortened]` marker is visible, and selecting its row loads the full text.
- The console has no errors or warnings. Keep screenshots and traces out of the repository.

Set `ESTELA_REDACT=0` only when debugging redaction on the local server; `build` always redacts.
