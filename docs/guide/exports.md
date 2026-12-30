# Reports and exports

Estela writes three kinds of files from one session:

| File | Command | For |
|---|---|---|
| Report: one `index.html` | `estela build`, or "Export report" in the workspace | Sharing a session with a person, who opens it in a browser |
| ATIF trajectory (JSON) | `estela export-atif` | Harbor datasets and evaluation, other ATIF tools |
| OTLP/JSON trace request | `estela export-otlp` | Tracing backends: Langfuse, LangSmith, Phoenix |

Each command takes the same session argument as `estela <path>`: a session file, `path#sessionId`, or a canonical Estela JSON trace. Without one they use `ESTELA_PATH`, and without that a bundled demo session. Each loads the session once; a session that cannot be loaded or a file that cannot be written exits with status 1 and the reason.

## Report

```sh
estela build <session> --out-dir report
```

This writes `report/index.html` (the default directory is `dist-static`). **`build` replaces the output directory after checking that it is safe to overwrite**: `--out-dir` must be a new path, an empty directory, or a directory containing only an earlier Estela `index.html` report. `/`, your working directory, your home directory, symbolic links, non-directories, and directories with other files are refused.

In the local viewer, "Export report" writes the same file to disk into a new directory `estela-report-<traceId>-<time>/` in the directory the server was started from, and shows the path. It never replaces an existing directory. In the DeepSeek Harness and Dim plugins, "Export report" delivers the HTML over the host connection for your browser to download instead of writing to disk.

The report is the session's workspace as one static page. It opens from disk (`file://`) in a browser with no server and no network: the data, script, styles, and fonts are inside the file. It has the timeline, ledger, Model saw, Compare, and cost, in the language that was active when it was exported (the browser's language for `build`), with the language and theme switches.

[Find in session](workspace.md#find-in-session) works offline across the view of every event, including those without an original record in the report. It skips text omitted from the view.

What the report holds:

- every event, with long texts shortened as in the workspace view;
- the full event and the original log record of the first 2,000 events or 20 MB, whichever is smaller; the header says when the report holds fewer than all events, and Raw says "not included in this report" for the others. To view one of those records, open the original session locally and select Raw.

A report is always redacted, whatever `ESTELA_REDACT` says, but redaction removes only your home directory and some token shapes. **Session text and file contents remain in the report. Read it before you share it.** See [Privacy and redaction](privacy.md).

## ATIF export

```sh
estela export-atif <session> --out trajectory.json
```

Writes one [ATIF v1.8](https://github.com/harbor-framework/harbor/blob/main/rfcs/0001-trajectory-format.md) trajectory and prints `Wrote <path>`. Without `--out` the file is `estela-<id>.atif.json` in the working directory, where `<id>` is the first 8 characters of the session id once everything but ASCII letters, digits, `_`, and `-` is removed (`session` when nothing is left), with `-2`, `-3`, … added if that file or symlink already exists. With `--out`, Estela creates missing parent folders, overwrites an existing regular file, and refuses to write through a symbolic link or to a directory or other non-regular file (the same rules apply to `export-otlp`). For either format, Estela stages the export in a private temporary file in the destination folder and publishes it only after the write and close succeed: on failure, an existing `--out` file stays intact, and no file is created at a new `--out` or default name (so the default name stays free). Estela tries to delete the temporary file; if deletion fails, the temporary file may remain in the destination folder.

- One step per prompt, per model request with its reply and tool calls, and per compaction. Each step lists the Estela event ids it came from in `extra.estela.eventIds`.
- Events a compaction removed produce no step; steps kept from before a compaction carry `is_copied_context: true`, and the compaction is a system step, with `extra.context_management` when the compaction records its trigger or token counts.
- Subagents are embedded trajectories in `subagent_trajectories`, referenced from the step that started them.
- Token counts go to each step's `metrics`. The list cost goes to `metrics.cost_usd` for each priced request, and `final_metrics.total_cost_usd` only when every request is priced; `extra.estela.pricing` names the price snapshot and how many requests are unpriced.

Validate a file with Harbor's validator:

```sh
uv run --python 3.12 --with harbor python -m harbor.utils.trajectory_validator trajectory.json
```

## OTLP export

```sh
estela export-otlp <session> --out session.otlp.json
```

Writes one OTLP/JSON `ExportTraceServiceRequest` (default name `estela-<id>.otlp.json`, with `<id>` as for ATIF). The spans carry the OpenTelemetry GenAI attributes of `gen-ai-dev/1.42.0-dev`: one `invoke_agent` span per agent lane, one `chat` span per model request with its usage and the messages the model saw, and one `execute_tool` span per tool call. Requests and tool calls a compaction later removed keep their spans; they are left out of the messages of the requests after the compaction. The OTLP export is experimental: the GenAI conventions have no release yet, so attribute names can change when Estela moves to a newer version. It carries no cost, because those conventions define no cost attribute.

Post the file to a backend yourself; Estela sends nothing. Langfuse and LangSmith accept OTLP/JSON as it is:

```sh
# Langfuse
curl -H "Content-Type: application/json" -u "$LANGFUSE_PUBLIC_KEY:$LANGFUSE_SECRET_KEY" \
  --data-binary @session.otlp.json https://cloud.langfuse.com/api/public/otel/v1/traces

# LangSmith
curl -H "Content-Type: application/json" \
  -H "x-api-key: $LANGSMITH_API_KEY" \
  -H "Langsmith-Project: default" \
  --data-binary @session.otlp.json https://api.smith.langchain.com/otel/v1/traces
```

The `Langsmith-Project` header is optional and selects the target project. LangSmith also accepts OTLP/protobuf on the same endpoint, and rejects spans whose `startTimeUnixNano` is outside ±24 hours of the current time (`HTTP 422`), so only recent sessions ingest as-is.

Phoenix takes OTLP/protobuf (and LangSmith accepts it too). Convert the file once with this script, saved as `otlp-to-pb.py`. OTLP/JSON writes trace and span ids as hex, while protobuf's JSON reader expects base64, so the script converts the ids first:

```python
import base64, json, sys
from google.protobuf.json_format import ParseDict
from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import ExportTraceServiceRequest
d = json.load(open(sys.argv[1]))
for rs in d["resourceSpans"]:
    for ss in rs["scopeSpans"]:
        for s in ss["spans"]:
            for k in ("traceId", "spanId", "parentSpanId"):
                if k in s: s[k] = base64.b64encode(bytes.fromhex(s[k])).decode()
sys.stdout.buffer.write(ParseDict(d, ExportTraceServiceRequest()).SerializeToString())
```

```sh
uv run --with opentelemetry-proto python otlp-to-pb.py session.otlp.json > session.otlp.pb
curl -H "Content-Type: application/x-protobuf" --data-binary @session.otlp.pb http://localhost:6006/v1/traces
```

The last line posts to a local Phoenix; for LangSmith protobuf, post `session.otlp.pb` to `https://api.smith.langchain.com/otel/v1/traces` with `x-api-key` (and optional `Langsmith-Project`). Both OTLP/JSON and OTLP/protobuf ingestion were verified against LangSmith (`https://api.smith.langchain.com/otel/v1/traces`; see [Export formats](../reference/export-formats.md#checks) for what it maps). The Langfuse and Phoenix recipes produce valid requests (16-byte trace ids, 8-byte span ids) and were not re-tested against live instances for this guide.

## Redaction of exports

ATIF and OTLP files are redacted like the local server: your home directory becomes `~` and the token shapes listed in [Privacy](privacy.md#what-redaction-covers) are replaced. `ESTELA_REDACT=0` writes the recorded text unredacted, for a dataset or backend that needs it:

```sh
ESTELA_REDACT=0 estela export-atif <session> --out trajectory.json
```

The full field mapping of both formats is in [Export formats](../reference/export-formats.md).
