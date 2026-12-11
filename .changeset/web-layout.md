---
"@rivus/estela": none
"@rivus/dsh-estela": none
---

Internal refactor reorganizing `apps/web/src` by real consumer: shared marks in `components/`, panel-only models and state under `workspace/`, the report export beside its shell client, and test support in `apps/web/test/support`. No UI or runtime behavior changes; `./embed` exports are unchanged.
