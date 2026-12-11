---
"@rivus/estela": none
"@rivus/dsh-estela": none
---

Internal refactor regrouping `@rivus/estela-kernel` modules by responsibility (`trace/`, `projection/`, `context/`, `export/`, and `cost/`) with only `index.ts` at the source root. Public exports are unchanged; the `./reconstruct` subpath entry now resolves to `src/context/reconstruct.ts`.
