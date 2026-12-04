---
"@rivus/dsh-estela": patch
---

Load, redact, and fit DeepSeek Harness sessions in a lazy `worker_threads` worker so opening large sessions does not stall dsh's event loop.
