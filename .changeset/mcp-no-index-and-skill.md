---
"@rivus/estela": minor
---

`estela mcp` takes `--index` / `--no-index` (default on), with the dev server's rules: `--no-index` runs the session catalog without reading or writing the session index, and has no effect with a session. The `@rivus/estela` package now ships `skills/estela/SKILL.md` at its root, where pnpm finds Agent Skills (`pnpm add -D @rivus/estela` then `pnpm approve` on pnpm 12.11+, or `pnpm add -g @rivus/estela` then `pnpm approve -g` on pnpm 12.24+).
