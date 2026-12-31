# @rivus/estela

Versions up to 0.1.0 were published as `@rivus/agent-trace`.

## 1.0.2

### Patch Changes

- [#259](https://github.com/PerfectPan/estela/pull/259) [`daa83b2`](https://github.com/PerfectPan/estela/commit/daa83b26182f25f94df197ac4548e0ed925b9cdf) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Clarify public interface, MCP, and export documentation and remove maintainer-only notes from user references.

- [#261](https://github.com/PerfectPan/estela/pull/261) [`adfcdc8`](https://github.com/PerfectPan/estela/commit/adfcdc834b82def2976eb6f7162cbab5f8285836) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Add a Quick start section to the user guide, document draggable workspace panes, package-manager runners, DevFrame credit, and JSON inspection controls, add JSON syntax highlighting and copy controls in the inspector, add draggable timeline and inspector resizers, exclude standalone browser and comparison sources from plugin embed Tailwind builds, and split standalone browser i18n messages.

## 1.0.1

### Patch Changes

- [#256](https://github.com/PerfectPan/estela/pull/256) [`c860a78`](https://github.com/PerfectPan/estela/commit/c860a78f4c5219e0afa83739bf79e9b6ad3ea641) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Upgrade to `@rivus/agent-kit@0.33.1` and fix post-1.0.0 session fidelity, OTLP streaming export, contrast, responsive layout, and UX copy issues across the web workspace, docs site, and Dim plugin.
  
  - Server & catalog: normalize all-`1` sentinel transcripts to unrecorded timestamps, bump `INDEX_CONTENT_REVISION` to `4`, and fall back to the first prompt snippet when a session title is missing.
  - Kernel & exports: fix lane-scoped tool-call name resolution, latest-match context reconstruction, exact zero cache-share pricing, unrecorded timestamp omission/clamping in ATIF/OTLP/MCP, request-level timeline granularity, and streaming `toOtlpStream` export to avoid large-session OOM.
  - Dim plugin: place each `request` before its own output events while preserving raw records and sequential `seq`.
  - Web UI & site: improve light/dark contrast, hide untimed timeline axes/brushes, fix merged bar hit-testing, resolve narrow-viewport overflow and Hero overlap, eliminate hidden dual-tree footer dead space, fold zero-count agents, unwrap `<USER_REQUEST>` display previews, add accessible labels/states, and align EN/zh-CN UX copy.

## 1.0.0

### Major Changes

- [#254](https://github.com/PerfectPan/estela/pull/254) [`664a39c`](https://github.com/PerfectPan/estela/commit/664a39cae0abf9d57471e256a3d3fa721eb1e348) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Stabilize `@rivus/estela` 1.0.0 and begin enforcing semantic versioning across the documented CLI commands, flags, exit codes, environment variables, MCP tools, self-contained HTML reports, and ATIF v1.8 exports.

### Patch Changes

- [#249](https://github.com/PerfectPan/estela/pull/249) [`5997d6b`](https://github.com/PerfectPan/estela/commit/5997d6bb8ee8e34c06cbbdb73739b8ddc4257d3a) Thanks [@nyx-cell](https://github.com/nyx-cell)! - Align repository formatting and React multi-component lint rules with `@perfectpan/lint-config` `v0.12.0`, splitting multi-component `.tsx` modules into single-component files and enforcing Vite+ config policy via `@perfectpan/lint-config/vite-config-policy` without changing runtime behavior.

- [#250](https://github.com/PerfectPan/estela/pull/250) [`014479f`](https://github.com/PerfectPan/estela/commit/014479f0f10cd627da2f763b31159b3700da44b0) Thanks [@nyx-cell](https://github.com/nyx-cell)! - Stack the workspace ledger and inspector vertically in narrow embedded containers and share wire validation guards across host plugins.

- [#247](https://github.com/PerfectPan/estela/pull/247) [`9a22c84`](https://github.com/PerfectPan/estela/commit/9a22c84dfebf32b2a1b1f97f5036bcb2c1a2ffcf) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Adopt `@perfectpan/lint-config` `v0.10.0` and split oversized modules and functions without changing external behavior.

- [#248](https://github.com/PerfectPan/estela/pull/248) [`d509f00`](https://github.com/PerfectPan/estela/commit/d509f00e0ce3b683a580c212f94517cada719cdd) Thanks [@nyx-cell](https://github.com/nyx-cell)! - Adopt `@perfectpan/lint-config` `v0.11.0` and refactor high-complexity functions and duplicate CLI setup without changing external behavior.

- [#253](https://github.com/PerfectPan/estela/pull/253) [`8f1700e`](https://github.com/PerfectPan/estela/commit/8f1700ee6c92e5611631aa6a34a0feb5670fe875) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Adopt `@perfectpan/lint-config` `v0.13.0` (`defineLint`) and fix `typescript/no-unsafe-type-assertion` violations across shared packages, apps, and host plugins without changing runtime behavior.

- [#254](https://github.com/PerfectPan/estela/pull/254) [`664a39c`](https://github.com/PerfectPan/estela/commit/664a39cae0abf9d57471e256a3d3fa721eb1e348) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Override the build-time `parse5` transitive dependency to `8.1.1` (`GHSA-wp8c-jm64-5g84`) and separate `@rivus/dsh-estela`'s `0.x` version policy note from `@rivus/estela`'s 1.0.0 policy.

- [#244](https://github.com/PerfectPan/estela/pull/244) [`af7e769`](https://github.com/PerfectPan/estela/commit/af7e76958c05534069d6b54b21ee4ee9a320e84b) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Consolidate internal packages into three layers (`kernel`, `core`, `server`), adopt discriminated unions across trace/view/session/UI state, and slim bundled CLI, web, and dsh-plugin outputs without changing external behavior.

- [#251](https://github.com/PerfectPan/estela/pull/251) [`0028d9c`](https://github.com/PerfectPan/estela/commit/0028d9ce5c66ae8439d3ed1176f5858f824da2e3) Thanks [@renovate](https://github.com/apps/renovate)! - Update runtime dependencies (`@devframes/agentic`, `devframe`) and bundled workspace dependencies (`@bomb.sh/router`, `es-toolkit`, `solid-js`, `@tanstack/solid-virtual`, `@fontsource/instrument-sans`, `@fontsource/jetbrains-mono`, and `tailwind-merge`) used by `@rivus/estela` and `@rivus/dsh-estela`.

## 0.8.1

### Patch Changes

- [#239](https://github.com/PerfectPan/estela/pull/239) [`bc5b095`](https://github.com/PerfectPan/estela/commit/bc5b09526d4afaea7a0a6e93c7e5085aa5dc954a) Thanks [@PerfectPan](https://github.com/PerfectPan)! - - `estela export-atif` now writes the ATIF file piece by piece through the same `writeJson` path as `estela export-otlp`, redacting and serializing each object as it is written instead of cloning the full redacted trajectory and building one document-sized string in memory. Large uncompacted sessions export with lower peak memory and no longer fail with `Invalid string length` when the aggregate document exceeds V8's single-string limit (as long as individual serialized leaves stay within it). The output is unchanged byte for byte.
  - `estela export-otlp` now hashes `trace.agent` and `trace.session.id` into every `spanId` (`invoke_agent`, `chat`, and `execute_tool`), matching the documented rule and preventing `spanId` collisions (such as LangSmith HTTP 409 duplicate-run rejections) when exporting multiple sessions of the same agent.

- [#241](https://github.com/PerfectPan/estela/pull/241) [`0abd427`](https://github.com/PerfectPan/estela/commit/0abd42760632c0ee4bf6cd954399a22396c2bf90) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Share the pure report HTML escaping, CSP header, and report-data injection helpers in `@rivus/estela-core` across the CLI report builder and the DeepSeek Harness plugin, and expose optional embedded report export support on `<estela-workspace>`.

## 0.8.0

### Minor Changes

- [#237](https://github.com/PerfectPan/estela/pull/237) [`fe49d68`](https://github.com/PerfectPan/estela/commit/fe49d682e6b0f072d90224b4dd0c61b1f56f8471) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Choose Compare sessions in the session browser or workspace to see changes in list cost, tokens, duration, context growth and tool results across two local runs. Swap the runs or open either session to inspect its events.

- [#235](https://github.com/PerfectPan/estela/pull/235) [`0107a75`](https://github.com/PerfectPan/estela/commit/0107a7500db3a5232385a2b12e046fedad7849a8) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Press `/` to find events in an open session, see matches on the timeline, and jump between them with `Enter` and `Shift+Enter`. Search runs locally on the loaded view and flags shortened events.

- [#228](https://github.com/PerfectPan/estela/pull/228) [`bd56cc1`](https://github.com/PerfectPan/estela/commit/bd56cc1e3e2875a061beb85b2dd3931b949fc919) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Live-follow running sessions in the workspace (`@rivus/estela` and `@rivus/dsh-estela`): newly written turns, requests, tool calls, compactions, subagent lanes, and list costs update without reloading the page using bounded incremental append deltas (`<= 512 KB`) with exact reset fallback, adaptive throttling, preserved filter/selection/scroll state, pinned-at-bottom auto-tail, and a Live/Paused toggle in the ledger toolbar.

- [#234](https://github.com/PerfectPan/estela/pull/234) [`4d701b5`](https://github.com/PerfectPan/estela/commit/4d701b584d02ed3806d5afb01969b2a1886df33f) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Search replies, recorded reasoning and tool results in the session browser and open the first matching event. Use `--no-content-index` to skip the bounded, redacted event cache while keeping title and prompt search.

- [#236](https://github.com/PerfectPan/estela/pull/236) [`3b3795f`](https://github.com/PerfectPan/estela/commit/3b3795fe3a4a6cbadbf81b188b1037974562842f) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Open Bottlenecks in the workspace to rank tools by calls, failures, elapsed time, and visible output size. Jump to a tool example or the request with the highest list cost, token count, or duration in a live session, a report, or the dsh View.

### Patch Changes

- [#225](https://github.com/PerfectPan/estela/pull/225) [`5318e6f`](https://github.com/PerfectPan/estela/commit/5318e6f9e9a7ebf3ad9f7e3cd80a7da1c8befe4a) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Drop non-finite or negative `tokensPerSecond` values in `summaryOf` so session catalog summaries omit overflowed rates consistently with workspace folds, avoid SQLite cache-miss loops, and never render `null` as `0 tok/s` in the session preview.

## 0.7.0

### Minor Changes

- [#203](https://github.com/PerfectPan/estela/pull/203) [`0e3d37a`](https://github.com/PerfectPan/estela/commit/0e3d37af8ce08f0be66c37b4d5873b7eba5b6447) Thanks [@renovate](https://github.com/apps/renovate)! - Upgrade `@rivus/agent-kit` to 0.28.0: add GitHub Copilot CLI session reading (`copilot`, `COPILOT_HOME`), Antigravity CLI subagent lanes, DimCode compaction and subagents, Pi system prompts and tool definitions, and Qoder CLI compaction tokens and hooks.

- [#217](https://github.com/PerfectPan/estela/pull/217) [`516f5de`](https://github.com/PerfectPan/estela/commit/516f5de2854127e4d0f4899ae3bcb000ff8e9f0c) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Add three read-only MCP tools (`estela_list_events`, `estela_diff_context`, and `estela_session_cost`), bringing `estela mcp` and `estela --mcp` to ten tools (eight in single-session mode): paginate events by turn, request, lane, or kind; compare model-visible context between two events on the same lane; and inspect list-price USD cost by session, lane, turn, or request with unpriced reasons and price snapshot version.

- [#211](https://github.com/PerfectPan/estela/pull/211) [`c066bdf`](https://github.com/PerfectPan/estela/commit/c066bdf2f740a6c71277c3164bbcec470ba97b3f) Thanks [@PerfectPan](https://github.com/PerfectPan)! - `estela mcp` takes `--index` / `--no-index` (default on), with the dev server's rules: `--no-index` runs the session catalog without reading or writing the session index, and has no effect with a session. The `@rivus/estela` package now ships `skills/estela/SKILL.md` at its root, where pnpm finds Agent Skills (`pnpm add -D @rivus/estela` then `pnpm approve` on pnpm 12.11+, or `pnpm add -g @rivus/estela` then `pnpm approve -g` on pnpm 12.24+).

- [#209](https://github.com/PerfectPan/estela/pull/209) [`7086902`](https://github.com/PerfectPan/estela/commit/708690290ad019335b5673b7d5a74388b3df5ad0) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Show output speed (tokens per second, Beta) for agents that record per-request durations, in the session header, request inspector, turn header, and session browser preview, and upgrade `@rivus/agent-kit` to 0.30.0 (adding Auggie CLI, Cline CLI, Goose, Kilo CLI, and Qwen Code session reading, and renaming Grok to Grok Build).

### Patch Changes

- [#222](https://github.com/PerfectPan/estela/pull/222) [`1797254`](https://github.com/PerfectPan/estela/commit/179725435025fad79af4bd1d97ae264ee4edc06b) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Freeze the ten MCP tools' result fields under semantic versioning in the public interface reference and complete the MCP tools reference with `estela_session_cost` breakdown shapes, `estela_list_events` literal flags, and database-agent `sizeBytes` coverage. No returned field changes.

- [#214](https://github.com/PerfectPan/estela/pull/214) [`a9b11d9`](https://github.com/PerfectPan/estela/commit/a9b11d99b24954fd0d4bb6962590596f254a9ef1) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Tighten the MCP tool result types to what the tools return: `estela_reconstruct` reports `completeness` as `full` or `partial`, `estela_list_requests` reports `granularity` as `turn` or `session`, and every `truncated` list is typed as arrays of keys and indexes. No returned field changes.

- [#223](https://github.com/PerfectPan/estela/pull/223) [`7c7518a`](https://github.com/PerfectPan/estela/commit/7c7518a5e9e27207fb930d768f83e8d342220d96) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Record `truncated` paths when `estela_list_sessions` / `estela_search_sessions` clips `error.reason` or `error.file`, `estela_session_summary` clips `agentVersion`, or `estela_list_requests` clips `model` or `finishReason`, matching `estela_list_events` and `estela_session_cost`, and narrow `estela_reconstruct` slot name and status TypeScript types.

- [#216](https://github.com/PerfectPan/estela/pull/216) [`9fa8329`](https://github.com/PerfectPan/estela/commit/9fa83296497008bf4a8f5d70a77fece1b5025d7a) Thanks [@PerfectPan](https://github.com/PerfectPan)! - `estela export-otlp` writes the OTLP file piece by piece, each object redacted and serialized as it is written, instead of building one document-sized string: sessions whose aggregate OTLP document exceeds V8's string limit (as long as each serialized leaf/attribute stays within V8's limit) no longer fail with `Invalid string length`, and a 100 MB session exports with substantially lower peak memory. The output is unchanged byte for byte. Both `export-atif` and `export-otlp` now stage writes to a private temporary file in the destination folder and publish only after write and close succeed, so a failure leaves an existing `--out` file intact and creates no file at a new `--out` or default path (removing the staging file best-effort), and `--out` refuses non-regular files in addition to symlinks and directories.

- [#217](https://github.com/PerfectPan/estela/pull/217) [`516f5de`](https://github.com/PerfectPan/estela/commit/516f5de2854127e4d0f4899ae3bcb000ff8e9f0c) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Reconcile session cost totals with per-lane totals when a log repeats a request event id.

- [#224](https://github.com/PerfectPan/estela/pull/224) [`33a8516`](https://github.com/PerfectPan/estela/commit/33a851670a1cec63634fb1d8e0d5396940ec1a10) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Omit output speed (`tokensPerSecond`) when extreme durations or token counts overflow the rate to a non-finite value, preventing offline reports from serializing `null` and failing report schema validation.

- [#205](https://github.com/PerfectPan/estela/pull/205) [`9804c17`](https://github.com/PerfectPan/estela/commit/9804c173dfb0a375b28978d1119d1788ea681b5d) Thanks [@renovate](https://github.com/apps/renovate)! - Upgrade the Vite+ build toolchain to 1.7.0 (`@voidzero-dev/vite-plus-core@8.3.8000` and `rolldown@1.2.19`).

- [#220](https://github.com/PerfectPan/estela/pull/220) [`2f4c813`](https://github.com/PerfectPan/estela/commit/2f4c813193ba11bb66f40b72ed5670b0a372bcad) Thanks [@renovate](https://github.com/apps/renovate)! - Upgrade the Vite+ build toolchain to 1.8.0 (`@voidzero-dev/vite-plus-core@8.3.8001` and `rolldown@1.2.19`).

## 0.6.2

### Patch Changes

- [#194](https://github.com/PerfectPan/estela/pull/194) [`742d878`](https://github.com/PerfectPan/estela/commit/742d87847a285ea7ab999305371f796fee5703cb) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Name the ⌘K button after what it does: "Go to events" moves focus to the event ledger, as a plain button without a search icon (CLI top bar and the dsh plugin's stats row), and the session list's button reads "Search sessions" because it focuses the search box.

- [#197](https://github.com/PerfectPan/estela/pull/197) [`6fd5018`](https://github.com/PerfectPan/estela/commit/6fd5018dd442d057ece3fde1471051351545dce4) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Keep what is looked up by out of redaction. With redaction on, an event or lane id that redaction would change (one that names the home directory, say) is shown as `@e<seq>` / `@l<n>` and every id input takes that form back, so `get-event`, "Export report", and `build` work for such ids. The MCP `cwd` filter matches the working directory as recorded, so two directories that redact to the same text are told apart. A report gives such ids their own aliases even with `ESTELA_REDACT=0`, so an exported report no longer fails to open them and two ids that redact alike do not get mixed up. Redacting a value keeps every value of object keys that redact to the same text (the later ones get `[#2](https://github.com/PerfectPan/estela/issues/2)`, `[#3](https://github.com/PerfectPan/estela/issues/3)`).

- [#196](https://github.com/PerfectPan/estela/pull/196) [`86cd569`](https://github.com/PerfectPan/estela/commit/86cd5698a2c5e9a2f5a302a1be4e6c4b93da4efc) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Start the dev server and `mcp` when one agent's session folder cannot be read (for example a `~/.claude` without search permission): the other agents' sessions are listed, and the terminal names that folder with `~` and the reason instead of exiting with `Could not index sessions` and suggesting `--no-index`. The `index` failure itself now shows the home directory as `~`, and `--pick` ends with that message instead of a stack trace when the session scan fails behind rows restored from the index.

## 0.6.1

### Patch Changes

- [#190](https://github.com/PerfectPan/estela/pull/190) [`6b452eb`](https://github.com/PerfectPan/estela/commit/6b452ebd1496c6dceb4bc6ea98e4772410238e35) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Use the singular label for a count of one in the session header ("1 turn", "1 request", "1 subagent", "1 failed tool call") and in the session browser's failed tool call flag, as the compaction count already did.

## 0.6.0

### Minor Changes

- [#165](https://github.com/PerfectPan/estela/pull/165) [`5c4f12c`](https://github.com/PerfectPan/estela/commit/5c4f12c3be6525c41cf801f65233cab08b0fdd1f) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Read more of each agent's log, from `@rivus/agent-kit` 0.27.0: DeepSeek Harness request durations, local subagents as lanes, and hooks; OpenCode and ZCode durations, compactions with their token counts, and subagent lanes; ZCode's recorded system prompt; DimCode run durations and reasoning; Kimi Code reasoning, compactions, hooks, and subagents; Codex tool definitions, hooks, and the token count before a compaction. ZCode 0.16.5 databases are read. A subagent the session records but whose log is missing shows a lane marked "log unavailable". A DimCode session keeps its cached summary across a start where nothing was written to it, as OpenCode and ZCode sessions do. On Windows, a session path typed with `\` is read by the kit itself.

- [#168](https://github.com/PerfectPan/estela/pull/168) [`a37c38b`](https://github.com/PerfectPan/estela/commit/a37c38b76a7694f89a8d3686208d45880208f83e) Thanks [@PerfectPan](https://github.com/PerfectPan)! - `estela_list_sessions` and `estela_search_sessions` now include each session's list cost (`costUsd`, `unpricedRequests`) and the price snapshot (`pricesVersion`), and `estela_session_summary` marks a subagent lane whose log is missing with `unavailable: true`.

- [#167](https://github.com/PerfectPan/estela/pull/167) [`a37c8f9`](https://github.com/PerfectPan/estela/commit/a37c8f9fe9809e4e14b1c3a2935771d97b1ead5c) Thanks [@PerfectPan](https://github.com/PerfectPan)! - The session browser's preview shows each session's list cost, priced from the request fields the kit's summary returns by the rules the workspace uses, so it matches the session header; it names the price snapshot, and cached costs are recomputed when the bundled prices change. A Codex request on the priority tier is priced at the tier's multiple of the list price.

### Patch Changes

- [#183](https://github.com/PerfectPan/estela/pull/183) [`1102350`](https://github.com/PerfectPan/estela/commit/1102350a11b3aebd0b58b701d5bdb8b552ee88f2) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Raw shows the original of an unchanged record in a compressed session log (such as a zstd log) after the log grew while the session was open, instead of reporting that the line holds a different record.

- [#184](https://github.com/PerfectPan/estela/pull/184) [`c6e8490`](https://github.com/PerfectPan/estela/commit/c6e8490c75ad9c9aed9c334468f91634711abf5c) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Raw reports the original of a compressed session log record as unavailable when the record is rewritten while the session is open, instead of displaying the rewritten record.

- [#178](https://github.com/PerfectPan/estela/pull/178) [`2f9dfaa`](https://github.com/PerfectPan/estela/commit/2f9dfaa8d673eaa00582da3c69bbeb9f29f0c7d8) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Show an indeterminate progress bar without `aria-valuenow` while the session file size is unknown (such as before `load-trace` reports total bytes or in embedded hosts), honoring `prefers-reduced-motion`.

- [#188](https://github.com/PerfectPan/estela/pull/188) [`49e1702`](https://github.com/PerfectPan/estela/commit/49e17023e904d8c5d9971db819a05dc790773a3a) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Document the `@rivus/dsh-estela` plugin boundary in the public interface reference and user guide.

- [#169](https://github.com/PerfectPan/estela/pull/169) [`5358a47`](https://github.com/PerfectPan/estela/commit/5358a47282d389c2f56980bc53a159aef25bbe61) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Point "could not read" errors for an unknown format generation to the issue tracker in both the CLI and the web UI.

## 0.5.0

### Minor Changes

- [#162](https://github.com/PerfectPan/estela/pull/162) [`39b3cb5`](https://github.com/PerfectPan/estela/commit/39b3cb599b98fd6fd5a6382240a636876b1d3dc9) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Read Antigravity CLI, DimCode, Kimi Code, and Qoder CLI sessions, and list ZCode, which was already read, by its product name. Redaction now also replaces Stripe, GitLab, Hugging Face, and Google keys, JWTs, Slack webhook URLs, the values of credential assignments such as `PASSWORD=` and `client_secret:`, `Authorization` header values, and URL passwords. A session title or first prompt cut inside a home path no longer shows the start of the user name, in any spelling. Both come from `@rivus/agent-kit` 0.26.0. ZCode and DimCode sessions now see commits still in the database's write-ahead log, as OpenCode sessions did. An OpenCode or ZCode session keeps its cached summary across a start where nothing was written to it, and `estela_list_sessions` reports `sizeBytes` 0 for it, since the database file holds other sessions too.

- [#157](https://github.com/PerfectPan/estela/pull/157) [`6b74185`](https://github.com/PerfectPan/estela/commit/6b74185dc6a586600fe900305a1fd30b5c7436f9) Thanks [@PerfectPan](https://github.com/PerfectPan)! - `estela --mcp` now requires a bearer token on the HTTP MCP route: clients send `Authorization: Bearer <token>` with the token printed at startup, or set `ESTELA_MCP_TOKEN` to choose one that survives restarts. `--mcp` is refused with a `--host` that is not a loopback address.

### Patch Changes

- [#78](https://github.com/PerfectPan/estela/pull/78) [`9845827`](https://github.com/PerfectPan/estela/commit/9845827fe2e21312291a96963fe67b8e7a32bdef) Thanks [@renovate](https://github.com/apps/renovate)! - The CLI bundle and the bundled web UI are built with Vite+ 1.5.0 (Vite 8.3.5 and Rolldown 1.2.16; the CLI bundle also moves to tsdown 0.23.4).

## 0.4.0

### Minor Changes

- [#133](https://github.com/PerfectPan/estela/pull/133) [`b59d076`](https://github.com/PerfectPan/estela/commit/b59d07641f32545217287620489ef42bb2e819e0) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Fix CLI port and loopback host handling and harden Estela against untrusted session content:
  
  - Exit cleanly with code 1 and a plain diagnostic when `--port` is already in use or listening fails ([#125](https://github.com/PerfectPan/estela/issues/125)).
  - Preserve explicit loopback hosts such as `127.0.0.1` and `[::1]` in the printed and opened URLs instead of rewriting to `localhost` ([#126](https://github.com/PerfectPan/estela/issues/126)).
  - Refuse `--no-auth` with non-loopback `--host` values, emit a startup warning when `--no-auth` is active, lock browser WebSocket/SSE `Origin` checks to the server's bound host and port (restricting wildcard binds to loopback and local interface IP literals), and restrict `~/.estela/devframe/` to mode `0700` on POSIX.
  - Refuse to wipe `/`, cwd, home, symlinks, non-directories, or unrelated non-empty directories in `build --out-dir` (while still allowing rebuilds over an earlier Estela report).
  - Use exclusive `-2`/`-3` suffix allocation for default ATIF/OTLP export filenames and refuse overwriting symbolic links passed to `--out`.
  - Enforce strict Content Security Policy headers on dev pages and `file://` reports, bound Zstandard decompression (512 MiB) and canonical trace JSON reads (256 MiB), harden read-only SQLite pragmas, and strip non-SGR terminal escape sequences and bidi format characters from error messages, DevFrame logs, and auth banners.

- [#140](https://github.com/PerfectPan/estela/pull/140) [`ab2c03e`](https://github.com/PerfectPan/estela/commit/ab2c03ec1608a4c8ab0d2ae8ab6500d95dd1d2e7) Thanks [@PerfectPan](https://github.com/PerfectPan)! - - With `--host 0.0.0.0` the printed and opened URLs use `http://127.0.0.1:<port>`, and with `--host ::` they use `http://[::1]:<port>`, instead of a `localhost` URL that another program on the other address family could answer ([#135](https://github.com/PerfectPan/estela/issues/135)).
  - A click on a subagent lane of the timeline selects that lane's request, and Shift-click there picks the request to compare with; the lane draws the selected and compared requests with rings.
  - The `--mcp` HTTP route serves only the seven Estela tools, as `estela mcp` does, without DevFrame's shared-state tool.
  - Stopping the local server or `estela mcp` with Ctrl-C, SIGTERM, or a closed terminal first writes the finished session summaries to the index, so the next launch does not compute them again.

### Patch Changes

- [#144](https://github.com/PerfectPan/estela/pull/144) [`569b329`](https://github.com/PerfectPan/estela/commit/569b3297b31499835d6bce749430aba49ab66b4c) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Windows fixes found by running the test suites on Windows:
  
  - Session paths reach the session reader with `/` separators, so a Claude Code session opened by path shows its subagents, and a Codex rollout or a Grok session given by path is recognized. A session opened by path gets the same trace id as when it is picked from the session list, as long as the path is spelled with the same letter case. Trace ids of Windows sessions change once with this release: a saved `#/s/<id>` link from an earlier version no longer opens its session, and the session index computes those summaries again.
  - `export-atif` and `export-otlp` without `--out` skip a default file name taken by a dangling symbolic link instead of writing to the link's target.
  - When several `estela` processes open a broken session index at the same time, the one rebuilding it waits for the others to close the file instead of running without the index.

## 0.3.1

### Patch Changes

- [#130](https://github.com/PerfectPan/estela/pull/130) [`e538b5e`](https://github.com/PerfectPan/estela/commit/e538b5eab72dcf4cf62c9a724e54a220e0bc522f) Thanks [@PerfectPan](https://github.com/PerfectPan)! - The bundled web UI moves to Solid 1.9.19, which carries upstream bug fixes and clears the seroval advisories that npm audit reports against Solid 1.9.15; seroval itself is not part of the browser bundle.

## 0.3.0

### Minor Changes

- [#114](https://github.com/PerfectPan/estela/pull/114) [`cc8c52d`](https://github.com/PerfectPan/estela/commit/cc8c52d6dd35dc289cb279ded0e370ad14272310) Thanks [@nyx-cell](https://github.com/nyx-cell)! - The workspace inspector has a Compare tab: pick another request of the same lane (or the request before the last compaction) and see which events entered the context, which a compaction hid, whether the system prompt or tools changed, and the change in recorded input tokens.

- [#116](https://github.com/PerfectPan/estela/pull/116) [`ff3b26e`](https://github.com/PerfectPan/estela/commit/ff3b26e3c7843d42e455c94c8155d1f88f19e050) Thanks [@nyx-cell](https://github.com/nyx-cell)! - The workspace and reports show what a session's recorded tokens cost at LiteLLM list prices: the session total with its cache hit rate, per turn, per agent, and per request with input, cache, and output shares. Requests without usage or with an unlisted model show cost as unavailable with the reason, and partial sums say how many requests they leave out. `export-atif` writes the same cost to ATIF's `cost_usd` fields.

### Patch Changes

- [#128](https://github.com/PerfectPan/estela/pull/128) [`0f4ca6b`](https://github.com/PerfectPan/estela/commit/0f4ca6b72e9fb3b415c1ab0e5973f504b4dba314) Thanks [@nyx-cell](https://github.com/nyx-cell)! - The help text, the MCP tool descriptions, and the package description say "agent" instead of "coding agent".

## 0.2.0

### Minor Changes

- [#68](https://github.com/PerfectPan/estela/pull/68) [`efcc621`](https://github.com/PerfectPan/estela/commit/efcc6213ea0821d264dc60c0ba973e59a948d73f) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Add export-atif and export-otlp: write a session as one ATIF v1.8 trajectory (for Harbor datasets and evaluation) or one OTLP/JSON request with OpenTelemetry GenAI attributes (for Langfuse, LangSmith, and Phoenix). Exports are redacted unless ESTELA_REDACT=0.

- [#70](https://github.com/PerfectPan/estela/pull/70) [`58d876a`](https://github.com/PerfectPan/estela/commit/58d876a2e6ed0a55cf4bb5bab71dceb2835a5485) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Read Pi, DeepSeek Harness and OpenCode sessions. The session list, workspace, reports, and exports find Pi's JSONL sessions, DeepSeek Harness's Zstandard logs, and OpenCode's SQLite database; a session in a shared database is opened as `opencode.db#<sessionId>`. `get-event` returns the original record of a compressed line or a database row, and a record changed since the session was loaded comes back as unavailable with the reason. A report decompresses a compressed log once for all of its events instead of once per event. The agent rail, picker, and marks use the product names Pi, DeepSeek Harness, OpenCode, and Gemini CLI, Claude sessions under a chats directory still load as Claude, and the README lists the new agents' homes and overrides.
  
  Sessions that share one OpenCode database keep independent cached summaries and search entries: each cache entry follows that session's own last write, and reading an original rejects a row changed after the session was loaded. A large OpenCode database does not make its sessions' summaries run one at a time.
  
  Keep the DSH and Pi marks readable at the list's small text size in both themes, and improve Gemini CLI's contrast on light backgrounds.

- [#80](https://github.com/PerfectPan/estela/pull/80) [`97415fa`](https://github.com/PerfectPan/estela/commit/97415fa996cf1a346bd95a0c152aafeee621a791) Thanks [@PerfectPan](https://github.com/PerfectPan)! - The ledger can list events by agent: the Turns / Agents toggle in the ledger bar draws one collapsible header per agent, the main agent first, with that agent's events under it. The kind chips, the time range, and the selected event carry over between the two layouts.

- [#118](https://github.com/PerfectPan/estela/pull/118) [`b09fca8`](https://github.com/PerfectPan/estela/commit/b09fca8c9d7292722a565ed0f761182370a7c703) Thanks [@nyx-cell](https://github.com/nyx-cell)! - `estela mcp` gives coding agents seven read-only tools to inspect earlier sessions: list and search sessions, a session summary, turns, model requests, one event, and the reconstruction at an event, each with a named input schema and a bounded, always redacted result. Without a path it serves every session on the machine instead of the demo trace. The dev server serves these tools over HTTP only with `--mcp`, because that route is not gated by the one-time code.

- [#107](https://github.com/PerfectPan/estela/pull/107) [`055fccf`](https://github.com/PerfectPan/estela/commit/055fccf59f683a35c8523a6246c5fcb5589bd79f) Thanks [@nyx-cell](https://github.com/nyx-cell)! - The project is now Estela: install and run it as `@rivus/estela` with the `estela` command, and rename `AGENT_TRACE_*` environment variables to `ESTELA_*` (old names are no longer read). The session index cache moved to `rivus-estela`; the old `rivus-agent-trace` cache directory can be deleted.

### Patch Changes

- [#83](https://github.com/PerfectPan/estela/pull/83) [`a2db8ab`](https://github.com/PerfectPan/estela/commit/a2db8ab7b7d24a6c7851cbb4a3aa7a7e3f6d3e09) Thanks [@PerfectPan](https://github.com/PerfectPan)! - The CLI now reads its command line once, through one route table: an unknown, repeated, or misplaced flag, a toggle written as `--open=false`, an out-of-range value, or a second session path fails with the cause and one fix line before any session is read or indexed, `estela <command> --help` describes each command (the top-level help lists `export-atif` and `export-otlp` too), and `--version` prints the package version instead of `0.0.0`. `--pick` with a session path and `build --pretty` are refused, an empty `ESTELA_PATH` counts as unset, a host that is also a command name is written `--host=build`, and `-h` or `-v` after an option that takes a value prints the help or the version.

- [#119](https://github.com/PerfectPan/estela/pull/119) [`3b497bd`](https://github.com/PerfectPan/estela/commit/3b497bd1de59695ca3cc4816dc83ccf7b5fee107) Thanks [@nyx-cell](https://github.com/nyx-cell)! - The bundled demo trace that `build`, `mcp`, and the exports open when no session is named is now a realistic Claude Code session: five turns with 34 requests and cache token counts, a `/compact`, two subagents, three failed tool calls, hooks, and prompt snapshots. All of it is invented.

- [#113](https://github.com/PerfectPan/estela/pull/113) [`7be92a6`](https://github.com/PerfectPan/estela/commit/7be92a64d633b3c84c6c387e4ce6e568ac4f41d9) Thanks [@nyx-cell](https://github.com/nyx-cell)! - Update DevFrame to 1.3.3. With the default `--host localhost`, the server listens on both 127.0.0.1 and ::1, and moves to the next free port when 7392 is taken on either address.

- [#72](https://github.com/PerfectPan/estela/pull/72) [`4d9610c`](https://github.com/PerfectPan/estela/commit/4d9610c3d1d9b8e5a048f9f6269bec2568c1e785) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Fix a flaky session index open under concurrent launches: node:sqlite reports extended result codes, and a reader that opens while another process converts the index to WAL or rebuilds it got SQLITE_BUSY_RECOVERY (261) or SQLITE_IOERR, which the open loop classified as fatal and gave up on the index. Busy and I/O errors are now matched as primary codes and retried until the open deadline.

- [#74](https://github.com/PerfectPan/estela/pull/74) [`dec702e`](https://github.com/PerfectPan/estela/commit/dec702e66d3669ea06a85191cec853a865be1fcf) Thanks [@renovate](https://github.com/apps/renovate)! - Update bundled Zod to 4.6.6 so oversized arrays, sets, and maps with size limits are rejected before their elements are validated.

- [#66](https://github.com/PerfectPan/estela/pull/66) [`e02d41a`](https://github.com/PerfectPan/estela/commit/e02d41a489f91a0be2e301e0c353f432bbc3429b) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Match the browser favicon to the new project logo.

- [#87](https://github.com/PerfectPan/estela/pull/87) [`8d49550`](https://github.com/PerfectPan/estela/commit/8d49550df4d9a05968c74bd82c847a7ef84e5379) Thanks [@PerfectPan](https://github.com/PerfectPan)! - Refresh bundled dependency resolution with the regenerated pnpm lockfile.

## 0.1.0

### Minor Changes

- The CLI requires Node.js 24, accepts a session path, and prints plain progress when output is piped or NO_COLOR is set.

- Sessions from Claude Code, Codex, and Grok load through one adapter protocol, including request usage, compaction, subagents, and hooks.

- Open a session browser over every Claude Code, Codex, and Grok session on this machine, with search, filters, a SQLite session index, and English and Chinese UI.

- Add the view trace (toView, fitView), timeline and ledger projections, reconstruct slot counts, and the load-trace, get-trace-view, and get-event RPCs with load progress and cancellation

- The session workspace shows load progress, the session header, an SVG timeline with a range brush, a virtualized ledger grouped by turn, and an inspector with Input, Output, Model saw, and Raw, in both themes and in English and Chinese.

- Ship one bundled package: dist/bin.mjs checks Node.js, dist/cli.mjs bundles the shell and workspace packages, and the web build is copied to dist/web; the Ready box shows one clickable URL

- Export a redacted report of one session from the workspace or with `build`; the report is a single index.html that opens from disk without a server, in the language it was exported in.

### Patch Changes

- Redaction also replaces the home directory inside git diff headers (a/<home>/…), without its leading slash, and JSON-escaped, in the local server, reports, and MCP.

- Read Claude Code prompt snapshots and the Codex base instructions, so Model saw shows the system prompt and tools a session recorded instead of unavailable

- Redaction now also hides PEM private key blocks, more token families (ASIA, gho_, ghu_, ghs_, ghr_, github_pat_, npm_) and more spellings of the home directory (URL-encoded, ~user, Windows forms). A token prefix glued to a preceding letter or digit is no longer redacted, which keeps words like `task-...` readable.

- Sessions are now read end to end through agent-kit. Claude Code sessions whose records carry no request id now show request and token counts; sessions under CLAUDE_CONFIG_DIR, CODEX_HOME, or GROK_HOME are found (an override replaces the default home), archived Codex sessions are listed; a malformed log line no longer fails a session — the session loads and the line is skipped; a session directory that cannot be read now shows as an error row instead of being left out silently; and Grok tool calls show the full arguments in the inspector, with the update's input keys merged in.

- Search now indexes the user's own prompts only (not injected or system text), and summarizing a large session no longer loads it whole.

- Upgrade @rivus/agent-kit to 0.21.1: Claude Code sessions whose records open with host-added text (system reminders, IDE context) now count turns and take prompts and titles from the user's text, and the trace view keeps that context in its own turn, so the session index recomputes once after upgrading. Homes hidden after a JSON escape, URL encoding or an ANSI colour are now redacted.
