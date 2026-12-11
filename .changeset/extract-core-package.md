---
"@rivus/estela": none
"@rivus/dsh-estela": none
---

Internal architecture refactor extracting the DevFrame-free `TraceStore`, `TraceIds`, `view-delta`, and `buildReport` modules into `@rivus/estela-core` (`packages/core`), leaving `@rivus/estela-rpc` focused on DevFrame RPC definitions and session list signaling.
