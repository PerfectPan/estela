# @rivus/dsh-estela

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
