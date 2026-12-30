// Every product claim comes from the root README.md and docs/architecture/overview.md.
// Commands, flags, paths, and format names stay in English in every locale.

export const en = {
  meta: {
    title: "Estela — Local session inspector for coding agents",
    description:
      "Local viewer for coding agent logs: request timeline, event ledger, per-request context reconstruction, list cost, and session comparison."
  },
  nav: {
    label: "Primary",
    skip: "Skip to content",
    features: "Capabilities",
    demo: "Demo",
    agents: "Agents",
    privacy: "Privacy",
    docs: "Docs",
    language: "Language",
    footer: "Footer",
    themeToDark: "Switch to dark theme",
    themeToLight: "Switch to light theme"
  },
  hero: {
    eyebrow: "Local session inspector",
    // The space between the two parts belongs to the language: English has one, Chinese none.
    titleLead: "What the model saw ",
    titleTail: "at every request.",
    lead: "Request timeline, event ledger, token counts, list cost, and per-request context reconstruction across 18 coding agents.",
    copy: "Copy command",
    copied: "Copied",
    copyFailed: "Could not copy command. Copy it manually.",
    demo: "Live demo",
    source: "GitHub",
    facts: ["Node.js 24+", "localhost only", "Read-only logs", "GPL-3.0-only"],
    scene: {
      label:
        "Session timeline: one bar per request sized by input tokens, a dashed compaction boundary, and two subagent lanes branching off the main lane.",
      sample: "Sample session",
      context: "Input tokens per request",
      compaction: "Compaction",
      lane: "Subagent lane",
      selected: "Model saw"
    }
  },
  answers: {
    eyebrow: "Capabilities",
    title: "Eight views over canonical session events.",
    items: [
      {
        id: "saw",
        title: "Context reconstruction",
        body: "System prompt, tool schemas, visible messages, and compaction-hidden events for any request. Unrecorded slots stay unavailable; nothing is estimated."
      },
      {
        id: "search",
        title: "Session browser and search",
        body: "Local sessions ordered by recency with filters for agent, project, and flags. Full-text search across titles, prompts, replies, reasoning, and tool results."
      },
      {
        id: "find",
        title: "In-session find",
        body: "Press / to search loaded turns and subagents. Matches appear on the timeline and work offline in reports and the dsh plugin."
      },
      {
        id: "compaction",
        title: "Compaction boundaries and context diff",
        body: "Dashed timeline rules with pre/post token counts, hidden-event lists, and side-by-side diffs of system prompts, tools, and messages between two requests."
      },
      {
        id: "tokens",
        title: "Token timeline and list cost",
        body: "Per-request input bars with prompt, failure, and compaction markers, plus LiteLLM snapshot list prices and cache shares. Unpriced requests are named, never zeroed."
      },
      {
        id: "bottlenecks",
        title: "Tool and request bottlenecks",
        body: "Tools ranked by call count, failures, elapsed time, and visible output bytes, with direct jumps to failed results and peak requests."
      },
      {
        id: "compare",
        title: "Session comparison",
        body: "Side-by-side deltas for list cost, tokens, duration, tool failures, request peaks, and main-lane input growth across two runs."
      },
      {
        id: "lanes",
        title: "Subagent lanes and live follow",
        body: "Dedicated timeline lanes per subagent, turn- or agent-grouped ledger views, and live incremental updates for active sessions."
      }
    ],
    // Sample titles and counts in the figures, not a recorded session.
    figure: {
      system: "System prompt",
      tools: "Tool schemas",
      messages: "Visible messages",
      removed: "Hidden by compaction",
      unavailable: "unavailable",
      toolCount: "24 tools",
      eventCount: "18 events",
      hiddenCount: "34 events",
      request: "Request",
      prompt: "Prompt",
      failed: "Failed tool call",
      main: "main",
      subagent: "subagent",
      searchQuery: "page size",
      searchHits: ["Set the page size to 50", "Read page size from the request"],
      openEvent: "Open event",
      findProgress: "3 / 42",
      toolCalls: "Tool calls",
      calls: "Calls",
      failedCalls: "Failed",
      totalTime: "Total time",
      toolRows: [
        { tool: "Bash", calls: "11", failed: "2", time: "24.8 sec" },
        { tool: "Read", calls: "10", failed: "0", time: "2 sec" },
        { tool: "Edit", calls: "9", failed: "1", time: "900 ms" }
      ],
      metric: "Metric",
      change: "Change",
      compareRows: [
        { metric: "List cost", a: "$0.35", b: "$0.22", change: "−$0.13" },
        { metric: "Output tokens", a: "6,192", b: "3,619", change: "−2,573" },
        { metric: "Input tokens", a: "911,563", b: "609,723", change: "−301,840" }
      ]
    }
  },
  showcase: {
    eyebrow: "Walkthrough",
    title: "32-second workspace walkthrough",
    lead: "Session search, compaction boundaries, Model saw, list cost, tool bottlenecks, and run comparison on sample sessions.",
    label:
      "Estela walkthrough video: search, compaction, Model saw, list cost, tool bottlenecks, and session comparison",
    meta: "1920 × 1080 · 60 fps · audio · dark UI"
  },
  demo: {
    eyebrow: "Live demo",
    title: "Static report preview",
    lead: "Redacted single-file index.html generated from the bundled demo session. Opens offline with no server.",
    open: "Open in new tab",
    frame: "Estela report of the bundled demo session",
    small: "Desktop workspace preview. Open on a wider screen or in a new tab."
  },
  commands: {
    eyebrow: "CLI",
    title: "Commands",
    lead: "Local server on localhost:7392 with automatic session indexing, terminal picker, static report export, and stdio MCP.",
    rows: [
      { command: "npx @rivus/estela", what: "Browse local sessions." },
      { command: "npx @rivus/estela <path>", what: "Open one session path." },
      { command: "npx @rivus/estela --pick", what: "Pick a session in the terminal." },
      { command: "npx @rivus/estela build <path>", what: "Build a single-file redacted index.html report." },
      { command: "npx @rivus/estela mcp", what: "Start the stdio MCP server with ten read-only tools." }
    ]
  },
  elsewhere: {
    eyebrow: "Integrations",
    title: "Exports, MCP, and plugin",
    items: [
      {
        name: "ATIF v1.8",
        command: "npx @rivus/estela export-atif <path>",
        body: "Harbor trajectory JSON with step-level canonical event ids and optional list-price metrics."
      },
      {
        name: "OTLP/JSON",
        command: "npx @rivus/estela export-otlp <path>",
        body: "ExportTraceServiceRequest with OpenTelemetry GenAI attributes for Langfuse, LangSmith, and Phoenix."
      },
      {
        name: "MCP",
        command: "npx @rivus/estela mcp",
        body: "Ten read-only tools over stdio for session discovery, event reads, cost breakdown, and context diffs."
      },
      {
        name: "dsh plugin",
        command: "dsh plugin add @rivus/dsh-estela",
        body: "Embedded Estela workspace inside DeepSeek Harness web alongside Chat and Trajectory."
      }
    ]
  },
  agents: {
    eyebrow: "Supported agents",
    title: "Eighteen agents, read from their native log paths.",
    lead: "Home directory overrides apply per agent. Missing directories show 0 sessions and the checked path; unparseable files report file, line, and reason.",
    grok: "Grok Build and Cline CLI record usage per turn; DimCode records usage per settlement. Other agents record usage per request."
  },
  privacy: {
    eyebrow: "Privacy",
    title: "Local processing and explicit boundaries",
    items: [
      {
        title: "Local only",
        body: "All parsing and rendering run on this machine. The dev server binds localhost and sends no telemetry."
      },
      {
        title: "Read-only access",
        body: "Session logs are never modified. Browser URLs use opaque session ids instead of filesystem paths."
      },
      {
        title: "Pattern redaction",
        body: "Home directory becomes ~, and known API key/token formats, private-key blocks, and labelled credential values such as PASSWORD= are replaced; unrecognized secrets remain."
      },
      {
        title: "Redacted reports",
        body: "Reports are always redacted regardless of ESTELA_REDACT. Review prompts and file excerpts before sharing."
      },
      {
        title: "Disposable cache",
        body: "The owner-only local index (mode 0600) stores titles, paths, metrics, and prompts unredacted, plus up to 32 KiB of redacted event text per session. Skip with --no-content-index or --no-index."
      }
    ]
  },
  docs: {
    eyebrow: "Documentation",
    title: "Guides and references",
    links: [
      { id: "readme", label: "README", body: "Overview, commands, and supported agents." },
      {
        id: "guide",
        label: "User guide",
        body: "Concepts, workspace, exports, MCP, dsh plugin, privacy, and troubleshooting."
      },
      { id: "reference", label: "Reference", body: "Public interface, MCP tools, and export formats." },
      { id: "architecture", label: "Architecture", body: "Package layers, wire protocol, and runtime invariants." },
      { id: "design", label: "Visual design", body: "Screens, tokens, and visual encoding rules." },
      { id: "contributing", label: "Contributing", body: "Workflow, verification gates, and release rules." }
    ]
  },
  docsSidebar: {
    guide: "Guide",
    reference: "Reference",
    design: "Visual design",
    fallbackNotice: "This page has no Chinese translation yet; the English original follows.",
    loadErrorNotice: "Could not load the Chinese version of this page.",
    retry: "Retry"
  },
  footer: {
    wake: "Estela (Spanish: wake) — read-only inspection of the session logs left by coding agents.",
    license: "GPL-3.0-only",
    changelog: "Changelog",
    security: "Security"
  }
};

export type Dictionary = typeof en;
