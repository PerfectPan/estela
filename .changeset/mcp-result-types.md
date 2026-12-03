---
"@rivus/estela": patch
---

Tighten the MCP tool result types to what the tools return: `estela_reconstruct` reports `completeness` as `full` or `partial`, `estela_list_requests` reports `granularity` as `turn` or `session`, and every `truncated` list is typed as arrays of keys and indexes. No returned field changes.
