---
"@rivus/estela": patch
---

`estela export-otlp` writes the OTLP file piece by piece, each object redacted and serialized as it is written, instead of building one string: a session of about 200 MB or more no longer fails with `Invalid string length`, and a 100 MB session exports with a peak memory of about 0.87 GB instead of 2.3 GB. The output is unchanged byte for byte. A write that fails now closes the file and removes it, so no truncated export is left behind.
