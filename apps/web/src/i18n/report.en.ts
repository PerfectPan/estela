export const reportEn = {
  title: "Report",
  export: "Export report",
  exporting: "Exporting…",
  downloaded: "Downloaded {{ filename }}",
  exportFailed: "Export failed: {{ reason }}",
  dialogTitle: "Export a report of this session",
  dialogBody:
    "The report is one index.html file that opens in a browser without a server. It is redacted: your home directory becomes ~, and known API key/token formats, private-key blocks, and labelled credential values such as PASSWORD= are replaced; unrecognized secrets remain.",
  dialogKeeps: "Session text and file contents remain in the report. Read it before you share it.",
  dialogLimit:
    "It holds every event as shown here, and the original records of the first {{ events }} events or {{ size }}, whichever is smaller.",
  cancel: "Cancel",
  confirm: "Export",
  writing: "Writing the report…",
  written: "Report written to",
  writtenDetail: "Original records included for {{ included }} of {{ total }} events.",
  failed: "Could not write the report: {{ reason }}",
  close: "Close",
  banner:
    "Static report, redacted: your home directory becomes ~, and known API key/token formats, private-key blocks, and labelled credential values such as PASSWORD= are replaced; unrecognized secrets remain. Session text and file contents remain.",
  truncated: "Original records are included for the first {{ included }} of {{ total }} events.",
  cappedNotice:
    "Long text is shortened to {{ count }} characters in this report. Events with an included original record show their full text when selected.",
  notIncluded: "The original record of this event is not included in this report.",
  fullNotIncluded: "Shortened in the view. The full text of this event is not included in this report."
};
