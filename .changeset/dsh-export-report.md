---
'@rivus/dsh-estela': minor
---

Add in-view "Export report" inside DeepSeek Harness (`dsh web`) to download one self-contained, always-redacted HTML report (`estela-report-<session>.html`) directly in the browser without writing files to disk. The report builds off-thread in the plugin's worker, uses system fonts and a strict `sha256` CSP, and opens offline from `file://` with theme/language switches, timeline, ledger, Model saw, Compare, Bottlenecks, Find in session, and list-price cost.
