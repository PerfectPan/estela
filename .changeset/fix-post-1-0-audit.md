---
"@rivus/estela": patch
"@rivus/dsh-estela": patch
---

Upgrade to `@rivus/agent-kit@0.33.1` and fix post-1.0.0 session fidelity, OTLP streaming export, contrast, responsive layout, and UX copy issues across the web workspace, docs site, and Dim plugin.

- Server & catalog: normalize all-`1` sentinel transcripts to unrecorded timestamps, bump `INDEX_CONTENT_REVISION` to `4`, and fall back to the first prompt snippet when a session title is missing.
- Kernel & exports: fix lane-scoped tool-call name resolution, latest-match context reconstruction, exact zero cache-share pricing, unrecorded timestamp omission/clamping in ATIF/OTLP/MCP, request-level timeline granularity, and streaming `toOtlpStream` export to avoid large-session OOM.
- Dim plugin: place each `request` before its own output events while preserving raw records and sequential `seq`.
- Web UI & site: improve light/dark contrast, hide untimed timeline axes/brushes, fix merged bar hit-testing, resolve narrow-viewport overflow and Hero overlap, eliminate hidden dual-tree footer dead space, fold zero-count agents, unwrap `<USER_REQUEST>` display previews, add accessible labels/states, and align EN/zh-CN UX copy.
