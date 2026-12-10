---
"@rivus/dsh-estela": patch
"@rivus/estela": patch
---

Drop non-finite or negative `tokensPerSecond` values in `summaryOf` so session catalog summaries omit overflowed rates consistently with workspace folds, avoid SQLite cache-miss loops, and never render `null` as `0 tok/s` in the session preview.
