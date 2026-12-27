# @rivus/dim-estela

Adds an **Estela** session panel to Dim (`dima web`) to inspect the current session branch's timeline, reconstructed prompt context, diffs, cost, and redacted HTML exports.

> **Status:** Experimental alpha targeting `dimcode-alpha 0.1.0-alpha.41`. Dim's plugin APIs are alpha and may change between releases.

## What it shows

- **Timeline and event ledger:** stacks cleanly inside Dim's default ~419px sidebar, showing turns, requests, token counts, tool calls, failures, and compaction markers.
- **Model saw:** reconstructs the prompt context sent to the model at each request (system prompt, tool schemas, compaction summary, earlier messages, and current turn).
- **Compare:** compares context changes and token deltas between two requests on the same branch.
- **List-price cost:** prices recorded tokens per request, turn, and session using the bundled LiteLLM price snapshot; missing fields stay unpriced rather than estimated.
- **Raw:** loads the original stored timeline event record for the selected entry.
- **Export report:** downloads a single self-contained, always-redacted HTML report (`estela-report-<session>.html`) that opens from `file://` without a server.

Missing data is never estimated or invented.

## Prerequisite: Node runtime

The plugin host runs inside Dim's Node runtime as a self-contained bundle with zero npm runtime dependencies (`@arcships/rutis` and all `@rivus/*` libraries are bundled into `dist/host.mjs`). Enable the system Node runtime once:

```sh
dima runtime config node --source system
dima runtime install node
dima runtime list
```

Wait until `node` reports `ready`.

## Install

Pack the workspace package and extract it to a directory (no `node_modules` or `package-lock.json` required), then install it into Dim:

```sh
pnpm --filter @rivus/dim-estela run build
mkdir -p /tmp/dim-estela
pnpm --filter @rivus/dim-estela pack --pack-destination /tmp
tar -xzf /tmp/rivus-dim-estela-*.tgz -C /tmp/dim-estela --strip-components=1
dima plugin install /tmp/dim-estela
dima plugin list
```

Confirm `estela` shows `running`.

## Usage

1. Start `dima web` and open a session chat view.
2. Open the extension menu and enable **Estela**.
3. Click events in the stacked ledger to inspect **Input**, **Output**, **Model saw**, **Compare**, or **Raw**.
4. Click **Export report** to download a redacted standalone HTML report for the active branch snapshot.

The panel follows Dim's theme (`light`/`dark`) and locale (`en`/`zh-CN`) live without mutating `document.documentElement`.

## Privacy and redaction

- Runs inside Dim's own host process; starts no extra server or HTTP route.
- Redaction is enabled by default across live views, raw records, and error messages, replacing home directory paths and known secret token patterns.
- Set `ESTELA_REDACT=0` before starting Dim to view recorded text unredacted; **Export report** HTML output is always redacted regardless of `ESTELA_REDACT`.

## Limits

- Targets alpha `dimcode-alpha 0.1.0-alpha.41` only; internal Dim plugin APIs may change.
- Shows only the active Dim session branch; no cross-agent session browser, ATIF/OTLP export, or MCP server (those live in `@rivus/estela`).
- Supports multi-segment forked branch reads; snapshots are cached in memory (LRU limit of 4).

## Uninstall

```sh
dima plugin remove estela
```

## License

Licensed under `GPL-3.0-only` ([`LICENSE`](LICENSE)). Third-party bundled notices are listed in `dist/THIRD-PARTY-NOTICES.txt`.
