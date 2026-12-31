# @rivus/dsh-estela

## 0.4.3

### Patch Changes

- [#259](https://github.com/PerfectPan/estela/pull/259) [`daa83b2`](https://github.com/PerfectPan/estela/commit/daa83b26182f25f94df197ac4548e0ed925b9cdf) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Clarify public interface, MCP, and export documentation and remove maintainer-only notes from user references.

- [#261](https://github.com/PerfectPan/estela/pull/261) [`adfcdc8`](https://github.com/PerfectPan/estela/commit/adfcdc834b82def2976eb6f7162cbab5f8285836) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Add a Quick start section to the user guide, document draggable workspace panes, package-manager runners, DevFrame credit, and JSON inspection controls, add JSON syntax highlighting and copy controls in the inspector, add draggable timeline and inspector resizers, exclude standalone browser and comparison sources from plugin embed Tailwind builds, and split standalone browser i18n messages.

## 0.4.2

### Patch Changes

- [#256](https://github.com/PerfectPan/estela/pull/256) [`c860a78`](https://github.com/PerfectPan/estela/commit/c860a78f4c5219e0afa83739bf79e9b6ad3ea641) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Upgrade to `@rivus/agent-kit@0.33.1` and fix post-1.0.0 session fidelity, OTLP streaming export, contrast, responsive layout, and UX copy issues across the web workspace, docs site, and Dim plugin.
  
  - Server & catalog: normalize all-`1` sentinel transcripts to unrecorded timestamps, bump `INDEX_CONTENT_REVISION` to `4`, and fall back to the first prompt snippet when a session title is missing.
  - Kernel & exports: fix lane-scoped tool-call name resolution, latest-match context reconstruction, exact zero cache-share pricing, unrecorded timestamp omission/clamping in ATIF/OTLP/MCP, request-level timeline granularity, and streaming `toOtlpStream` export to avoid large-session OOM.
  - Dim plugin: place each `request` before its own output events while preserving raw records and sequential `seq`.
  - Web UI & site: improve light/dark contrast, hide untimed timeline axes/brushes, fix merged bar hit-testing, resolve narrow-viewport overflow and Hero overlap, eliminate hidden dual-tree footer dead space, fold zero-count agents, unwrap `<USER_REQUEST>` display previews, add accessible labels/states, and align EN/zh-CN UX copy.

## 0.4.1

### Patch Changes

- [#249](https://github.com/PerfectPan/estela/pull/249) [`5997d6b`](https://github.com/PerfectPan/estela/commit/5997d6bb8ee8e34c06cbbdb73739b8ddc4257d3a) Thanks [@nyx-cell](https://github.com/nyx-cell)! - Align repository formatting and React multi-component lint rules with `@perfectpan/lint-config` `v0.12.0`, splitting multi-component `.tsx` modules into single-component files and enforcing Vite+ config policy via `@perfectpan/lint-config/vite-config-policy` without changing runtime behavior.

- [#250](https://github.com/PerfectPan/estela/pull/250) [`014479f`](https://github.com/PerfectPan/estela/commit/014479f0f10cd627da2f763b31159b3700da44b0) Thanks [@nyx-cell](https://github.com/nyx-cell)! - Stack the workspace ledger and inspector vertically in narrow embedded containers and share wire validation guards across host plugins.

- [#247](https://github.com/PerfectPan/estela/pull/247) [`9a22c84`](https://github.com/PerfectPan/estela/commit/9a22c84dfebf32b2a1b1f97f5036bcb2c1a2ffcf) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Adopt `@perfectpan/lint-config` `v0.10.0` and split oversized modules and functions without changing external behavior.

- [#248](https://github.com/PerfectPan/estela/pull/248) [`d509f00`](https://github.com/PerfectPan/estela/commit/d509f00e0ce3b683a580c212f94517cada719cdd) Thanks [@nyx-cell](https://github.com/nyx-cell)! - Adopt `@perfectpan/lint-config` `v0.11.0` and refactor high-complexity functions and duplicate CLI setup without changing external behavior.

- [#253](https://github.com/PerfectPan/estela/pull/253) [`8f1700e`](https://github.com/PerfectPan/estela/commit/8f1700ee6c92e5611631aa6a34a0feb5670fe875) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Adopt `@perfectpan/lint-config` `v0.13.0` (`defineLint`) and fix `typescript/no-unsafe-type-assertion` violations across shared packages, apps, and host plugins without changing runtime behavior.

- [#254](https://github.com/PerfectPan/estela/pull/254) [`664a39c`](https://github.com/PerfectPan/estela/commit/664a39cae0abf9d57471e256a3d3fa721eb1e348) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Override the build-time `parse5` transitive dependency to `8.1.1` (`GHSA-wp8c-jm64-5g84`) and separate `@rivus/dsh-estela`'s `0.x` version policy note from `@rivus/estela`'s 1.0.0 policy.

- [#244](https://github.com/PerfectPan/estela/pull/244) [`af7e769`](https://github.com/PerfectPan/estela/commit/af7e76958c05534069d6b54b21ee4ee9a320e84b) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Consolidate internal packages into three layers (`kernel`, `core`, `server`), adopt discriminated unions across trace/view/session/UI state, and slim bundled CLI, web, and dsh-plugin outputs without changing external behavior.

- [#251](https://github.com/PerfectPan/estela/pull/251) [`0028d9c`](https://github.com/PerfectPan/estela/commit/0028d9ce5c66ae8439d3ed1176f5858f824da2e3) Thanks [@renovate](https://github.com/apps/renovate)! - Update runtime dependencies (`@devframes/agentic`, `devframe`) and bundled workspace dependencies (`@bomb.sh/router`, `es-toolkit`, `solid-js`, `@tanstack/solid-virtual`, `@fontsource/instrument-sans`, `@fontsource/jetbrains-mono`, and `tailwind-merge`) used by `@rivus/estela` and `@rivus/dsh-estela`.

## 0.4.0

### Minor Changes

- [#241](https://github.com/PerfectPan/estela/pull/241) [`0abd427`](https://github.com/PerfectPan/estela/commit/0abd42760632c0ee4bf6cd954399a22396c2bf90) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Add in-view "Export report" inside DeepSeek Harness (`dsh web`) to download one self-contained, always-redacted HTML report (`estela-report-<session>.html`) directly in the browser without writing files to disk. The report builds off-thread in the plugin's worker, uses system fonts and a strict `sha256` CSP, and opens offline from `file://` with theme/language switches, timeline, ledger, Model saw, Compare, Bottlenecks, Find in session, and list-price cost.

## 0.3.0

### Minor Changes

- [#235](https://github.com/PerfectPan/estela/pull/235) [`0107a75`](https://github.com/PerfectPan/estela/commit/0107a7500db3a5232385a2b12e046fedad7849a8) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Press `/` to find events in an open session, see matches on the timeline, and jump between them with `Enter` and `Shift+Enter`. Search runs locally on the loaded view and flags shortened events.

- [#228](https://github.com/PerfectPan/estela/pull/228) [`bd56cc1`](https://github.com/PerfectPan/estela/commit/bd56cc1e3e2875a061beb85b2dd3931b949fc919) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Live-follow running sessions in the workspace (`@rivus/estela` and `@rivus/dsh-estela`): newly written turns, requests, tool calls, compactions, subagent lanes, and list costs update without reloading the page using bounded incremental append deltas (`<= 512 KB`) with exact reset fallback, adaptive throttling, preserved filter/selection/scroll state, pinned-at-bottom auto-tail, and a Live/Paused toggle in the ledger toolbar.

- [#236](https://github.com/PerfectPan/estela/pull/236) [`3b3795f`](https://github.com/PerfectPan/estela/commit/3b3795fe3a4a6cbadbf81b188b1037974562842f) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Open Bottlenecks in the workspace to rank tools by calls, failures, elapsed time, and visible output size. Jump to a tool example or the request with the highest list cost, token count, or duration in a live session, a report, or the dsh View.

### Patch Changes

- [#225](https://github.com/PerfectPan/estela/pull/225) [`5318e6f`](https://github.com/PerfectPan/estela/commit/5318e6f9e9a7ebf3ad9f7e3cd80a7da1c8befe4a) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Drop non-finite or negative `tokensPerSecond` values in `summaryOf` so session catalog summaries omit overflowed rates consistently with workspace folds, avoid SQLite cache-miss loops, and never render `null` as `0 tok/s` in the session preview.

## 0.2.0

### Minor Changes

- [#203](https://github.com/PerfectPan/estela/pull/203) [`0e3d37a`](https://github.com/PerfectPan/estela/commit/0e3d37af8ce08f0be66c37b4d5873b7eba5b6447) Thanks [@renovate](https://github.com/apps/renovate)! - Upgrade `@rivus/agent-kit` to 0.28.0: add GitHub Copilot CLI session reading (`copilot`, `COPILOT_HOME`), Antigravity CLI subagent lanes, DimCode compaction and subagents, Pi system prompts and tool definitions, and Qoder CLI compaction tokens and hooks.

- [#209](https://github.com/PerfectPan/estela/pull/209) [`7086902`](https://github.com/PerfectPan/estela/commit/708690290ad019335b5673b7d5a74388b3df5ad0) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Show output speed (tokens per second, Beta) for agents that record per-request durations, in the session header, request inspector, turn header, and session browser preview, and upgrade `@rivus/agent-kit` to 0.30.0 (adding Auggie CLI, Cline CLI, Goose, Kilo CLI, and Qwen Code session reading, and renaming Grok to Grok Build).

### Patch Changes

- [#218](https://github.com/PerfectPan/estela/pull/218) [`42d3988`](https://github.com/PerfectPan/estela/commit/42d3988ace3ce74f0ab75080ff771ac1e8585aad) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Load, redact, and fit DeepSeek Harness sessions in a lazy `worker_threads` worker so opening large sessions does not stall dsh's event loop.

- [#217](https://github.com/PerfectPan/estela/pull/217) [`516f5de`](https://github.com/PerfectPan/estela/commit/516f5de2854127e4d0f4899ae3bcb000ff8e9f0c) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Reconcile session cost totals with per-lane totals when a log repeats a request event id.

- [#224](https://github.com/PerfectPan/estela/pull/224) [`33a8516`](https://github.com/PerfectPan/estela/commit/33a851670a1cec63634fb1d8e0d5396940ec1a10) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Omit output speed (`tokensPerSecond`) when extreme durations or token counts overflow the rate to a non-finite value, preventing offline reports from serializing `null` and failing report schema validation.

- [#205](https://github.com/PerfectPan/estela/pull/205) [`9804c17`](https://github.com/PerfectPan/estela/commit/9804c173dfb0a375b28978d1119d1788ea681b5d) Thanks [@renovate](https://github.com/apps/renovate)! - Upgrade the Vite+ build toolchain to 1.7.0 (`@voidzero-dev/vite-plus-core@8.3.8000` and `rolldown@1.2.19`).

- [#220](https://github.com/PerfectPan/estela/pull/220) [`2f4c813`](https://github.com/PerfectPan/estela/commit/2f4c813193ba11bb66f40b72ed5670b0a372bcad) Thanks [@renovate](https://github.com/apps/renovate)! - Upgrade the Vite+ build toolchain to 1.8.0 (`@voidzero-dev/vite-plus-core@8.3.8001` and `rolldown@1.2.19`).

## 0.1.2

### Patch Changes

- [#194](https://github.com/PerfectPan/estela/pull/194) [`742d878`](https://github.com/PerfectPan/estela/commit/742d87847a285ea7ab999305371f796fee5703cb) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Name the ⌘K button after what it does: "Go to events" moves focus to the event ledger, as a plain button without a search icon (CLI top bar and the dsh plugin's stats row), and the session list's button reads "Search sessions" because it focuses the search box.

- [#197](https://github.com/PerfectPan/estela/pull/197) [`6fd5018`](https://github.com/PerfectPan/estela/commit/6fd5018dd442d057ece3fde1471051351545dce4) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Keep what is looked up by out of redaction. With redaction on, an event or lane id that redaction would change (one that names the home directory, say) is shown as `@e<seq>` / `@l<n>` and every id input takes that form back, so `get-event`, "Export report", and `build` work for such ids. The MCP `cwd` filter matches the working directory as recorded, so two directories that redact to the same text are told apart. A report gives such ids their own aliases even with `ESTELA_REDACT=0`, so an exported report no longer fails to open them and two ids that redact alike do not get mixed up. Redacting a value keeps every value of object keys that redact to the same text (the later ones get `[#2](https://github.com/PerfectPan/estela/issues/2)`, `[#3](https://github.com/PerfectPan/estela/issues/3)`).

## 0.1.1

### Patch Changes

- [#193](https://github.com/PerfectPan/estela/pull/193) [`837e21d`](https://github.com/PerfectPan/estela/commit/837e21d1bdd254421f3696306d9f247563a675c9) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Expand the `@rivus/dsh-estela` README with screenshots, usage, limits, privacy details, and documentation links.

- [#190](https://github.com/PerfectPan/estela/pull/190) [`6b452eb`](https://github.com/PerfectPan/estela/commit/6b452ebd1496c6dceb4bc6ea98e4772410238e35) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Use the singular label for a count of one in the session header ("1 turn", "1 request", "1 subagent", "1 failed tool call") and in the session browser's failed tool call flag, as the compaction count already did.

## 0.1.0

### Minor Changes

- [#188](https://github.com/PerfectPan/estela/pull/188) [`49e1702`](https://github.com/PerfectPan/estela/commit/49e17023e904d8c5d9971db819a05dc790773a3a) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Release the `@rivus/dsh-estela` DeepSeek Harness plugin for `dsh web`, adding an Estela View tab beside Chat and Trajectory with the session ledger, timeline, Model saw, Compare, Raw inspector, and list-price cost.
