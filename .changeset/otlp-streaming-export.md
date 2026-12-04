---
"@rivus/estela": patch
---

`estela export-otlp` writes the OTLP file piece by piece, each object redacted and serialized as it is written, instead of building one document-sized string: sessions whose aggregate OTLP document exceeds V8's string limit (as long as each serialized leaf/attribute stays within V8's limit) no longer fail with `Invalid string length`, and a 100 MB session exports with substantially lower peak memory. The output is unchanged byte for byte. Both `export-atif` and `export-otlp` now stage writes to a private temporary file in the destination folder and publish only after write and close succeed, so a failure leaves an existing `--out` file intact and creates no file at a new `--out` or default path (removing the staging file best-effort), and `--out` refuses non-regular files in addition to symlinks and directories.
