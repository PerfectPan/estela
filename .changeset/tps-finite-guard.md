---
"@rivus/dsh-estela": patch
"@rivus/estela": patch
---

Omit output speed (`tokensPerSecond`) when extreme durations or token counts overflow the rate to a non-finite value, preventing offline reports from serializing `null` and failing report schema validation.
