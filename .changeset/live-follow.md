---
'@rivus/estela': minor
'@rivus/dsh-estela': minor
---

Live-follow running sessions in the workspace (`@rivus/estela` and `@rivus/dsh-estela`): newly written turns, requests, tool calls, compactions, subagent lanes, and list costs update without reloading the page using bounded incremental append deltas (`<= 512 KB`) with exact reset fallback, adaptive throttling, preserved filter/selection/scroll state, pinned-at-bottom auto-tail, and a Live/Paused toggle in the ledger toolbar.
