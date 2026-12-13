---
"@rivus/estela": patch
---

- `estela export-atif` now writes the ATIF file piece by piece through the same `writeJson` path as `estela export-otlp`, redacting and serializing each object as it is written instead of cloning the full redacted trajectory and building one document-sized string in memory. Large uncompacted sessions export with lower peak memory and no longer fail with `Invalid string length` when the aggregate document exceeds V8's single-string limit (as long as individual serialized leaves stay within it). The output is unchanged byte for byte.
- `estela export-otlp` now hashes `trace.agent` and `trace.session.id` into every `spanId` (`invoke_agent`, `chat`, and `execute_tool`), matching the documented rule and preventing `spanId` collisions (such as LangSmith HTTP 409 duplicate-run rejections) when exporting multiple sessions of the same agent.
