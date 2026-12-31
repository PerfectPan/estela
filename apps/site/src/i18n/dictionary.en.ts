// Every product claim comes from the root README.md and docs/architecture/overview.md.
// Commands, flags, paths, and format names stay in English in every locale.

export const en = {
  meta: {
    title: "Estela — Local session inspector for agents",
    description:
      "Inspect local agent session logs: see which messages were in context, what compaction removed, token usage, list cost, and session comparisons."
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
    title: "Estela",
    subtitle: "Local session inspector for agents",
    lead: "When an agent misses an instruction, open its local session log and select the request. See which messages were still in context and which ones compaction removed.",
    copy: "Copy command",
    copyCommandLabel: "Copy command:",
    packageManagerLabel: "Package manager",
    copied: "Copied",
    copyFailed: "Select the command and copy it manually.",
    demo: "Preview the sample report",
    source: "View source on GitHub",
    facts: [
      "Requires Node.js 24+",
      "Listens on localhost by default. Sends no telemetry.",
      "Reads logs without changing them"
    ],
    scene: {
      label:
        "Sample session timeline: one bar per request sized by input tokens, a dashed compaction boundary between request 22 and request 23, and two subagent lanes branching off the main lane.",
      sample: "Sample session",
      context: "Input tokens per request",
      compaction: "Compaction",
      lane: "Subagent lane",
      selected: "Selected",
      mainLane: "Main agent",
      subagentLane: "Subagent",
      previousMilestone: "Previous milestone",
      nextMilestone: "Next milestone",
      playTimeline: "Play timeline",
      pauseTimeline: "Pause timeline",
      milestonesLabel: "Timeline milestones",
      milestoneLabels: ["Start", "Branch 1", "Peak", "After compaction", "Branch 2", "Later growth"]
    }
  },
  answers: {
    title: "What happened in this session?",
    items: [
      {
        id: "saw",
        title: "Context reconstruction",
        body: "Select a request to see which messages were in context. Anything the log didn’t record is marked unavailable."
      },
      {
        id: "search",
        title: "Session browser and search",
        body: "Find an earlier session. Search titles, prompts, and indexed excerpts from replies, reasoning, and tool results."
      },
      {
        id: "find",
        title: "In-session find",
        body: "Find text in this session. Press / to search the loaded events and jump to a match."
      },
      {
        id: "compaction",
        title: "Compaction boundaries and context diff",
        body: "Dashed rules mark compaction with pre/post token counts, hidden-event lists, and side-by-side diffs of system prompts, tools, and messages."
      },
      {
        id: "tokens",
        title: "Token timeline and list cost",
        body: "Per-request input bars with prompt, failure, and compaction markers, plus versioned LiteLLM list prices and cache shares. Unpriced requests are named, never zeroed."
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
      unavailable: "Unavailable",
      sawRecorded: "Recorded slots",
      sawAll: "Show unavailable",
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
      searchHighlight: "Highlight query",
      searchTop: "Focus match",
      openEvent: "Open event",
      findProgress: ["1 of 3", "2 of 3", "3 of 3"],
      findNext: "Next match",
      compactionBefore: "Before",
      compactionAfter: "After",
      tokensPeak: "Peak",
      tokensPost: "After compaction",
      toolCalls: "Tool calls",
      calls: "Calls",
      failedCalls: "Failed",
      totalTime: "Total time",
      toolRows: [
        { tool: "Bash", calls: "11", failed: "2", failedCount: 2, time: "24.8 sec" },
        { tool: "Read", calls: "10", failed: "0", failedCount: 0, time: "2 sec" },
        { tool: "Edit", calls: "9", failed: "1", failedCount: 1, time: "900 ms" }
      ],
      metric: "Metric",
      change: "Change",
      compareSnapshot: "LiteLLM 2026-11-23-e6573ba",
      compareForward: "A → B",
      compareReverse: "B → A",
      compareRows: [
        { metric: "List cost", a: "$0.35", b: "$0.22", change: "−$0.13", reverseChange: "+$0.13" },
        { metric: "Output tokens", a: "6,192", b: "3,619", change: "−2,573", reverseChange: "+2,573" },
        { metric: "Input tokens", a: "911,563", b: "609,723", change: "−301,840", reverseChange: "+301,840" }
      ],
      lanesTrace: "Trace branch",
      lanesAll: "All lanes"
    }
  },
  showcase: {
    title: "Watch a session walkthrough (32 seconds)",
    lead: "See how to inspect context, compaction boundaries, token usage, tool bottlenecks, and session comparisons.",
    label:
      "Estela walkthrough video: context inspection, compaction boundaries, token usage, tool bottlenecks, and session comparison",
    meta: "Follow a request through context inspection, compaction, and session comparison."
  },
  demo: {
    title: "Explore a sample session",
    lead: "Select a request to inspect its context. This redacted HTML report also opens offline.",
    open: "Open sample report in a new tab",
    frame: "Interactive Estela report for a sample session",
    small: "Open the report in a new tab to inspect a request.",
    outputLabel: "Output"
  },
  commands: {
    title: "Run Estela locally",
    lead: "Starts a local server on localhost:7392 with automatic indexing, a terminal picker, static report export, and stdio MCP.",
    pathHint: "Replace path/to/session.jsonl with your log path.",
    rows: [
      { command: "npx @rivus/estela", what: "Browse local sessions." },
      { command: "npx @rivus/estela path/to/session.jsonl", what: "Open one session log." },
      { command: "npx @rivus/estela --pick", what: "Pick a session in the terminal." },
      {
        command: "npx @rivus/estela build path/to/session.jsonl",
        what: "Build a single-file redacted index.html report."
      },
      { command: "npx @rivus/estela mcp", what: "Start the stdio MCP server with ten read-only tools." }
    ]
  },
  elsewhere: {
    title: "Use session data in other tools",
    items: [
      {
        id: "atif",
        name: "ATIF v1.8",
        commands: ["npx @rivus/estela export-atif path/to/session.jsonl"],
        body: "Harbor trajectory JSON with step-level canonical event ids and optional list-price metrics."
      },
      {
        id: "otlp",
        name: "OTLP/JSON",
        commands: ["npx @rivus/estela export-otlp path/to/session.jsonl"],
        body: "Save an OpenTelemetry trace as JSON. The export guide shows how to send it to your backend."
      },
      {
        id: "mcp",
        name: "MCP",
        linkLabel: "Read the MCP setup guide",
        linkSplat: "guide/mcp",
        body: "Ten read-only tools over stdio for session discovery, event reads, cost breakdown, and context diffs."
      },
      {
        id: "dsh",
        name: "dsh plugin",
        commands: ["dsh plugin --profile web add @rivus/dsh-estela", "dsh web"],
        body: "Inspect the open conversation in DeepSeek Harness Web."
      }
    ]
  },
  agents: {
    title: "Supported agents (18)",
    lead: "Each agent’s home directory override applies. Missing directories show 0 sessions and the checked path; failed reads show the available diagnostic.",
    matrixLink: "Default paths and recording limits",
    grok: "Grok Build and Cline CLI record usage per turn; Cline CLI provides input tokens only. DimCode records usage per settlement. Other agents record usage per model call."
  },
  privacy: {
    title: "What stays on this machine?",
    items: [
      {
        title: "Local by default",
        body: "The local server listens on localhost by default. Estela sends no telemetry."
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
        title: "Local index controls",
        body: "The owner-only index (mode 0600 on POSIX) stores titles, paths, and prompts unredacted. --no-content-index skips reply, reasoning, and tool-result indexing; titles and prompts are still stored. --no-index skips reading and writing the index. To erase an existing index, stop Estela and remove its cache directory."
      }
    ]
  },
  docs: {
    title: "Guides and reference",
    links: [
      {
        id: "getting-started",
        splat: "guide/getting-started",
        label: "Get started",
        body: "Open your first local session."
      },
      {
        id: "public-interface",
        splat: "reference/public-interface",
        label: "CLI reference",
        body: "Look up commands, options, and exit codes."
      },
      {
        id: "mcp-tools",
        splat: "reference/mcp-tools",
        label: "MCP tools",
        body: "Look up tool inputs and returned fields."
      },
      {
        id: "export-formats",
        splat: "reference/export-formats",
        label: "Export formats",
        body: "See how session data maps to ATIF and OpenTelemetry."
      }
    ],
    contributingLabel: "Contribute on GitHub (English)"
  },
  docsSidebar: {
    guide: "Guide",
    reference: "Reference",
    fallbackNotice: "This page is available in English.",
    loadErrorEn: "Couldn't load English.",
    loadErrorZh: "Couldn't load Chinese.",
    loadErrorPage: "Couldn't load this page.",
    retryEn: "Retry English",
    retryZh: "Retry Chinese",
    retryPage: "Retry"
  },
  footer: {
    wake: "Estela is Spanish for the wake a ship leaves behind.",
    builtWithPrefix: "Local CLI server and MCP host built on ",
    builtWithSuffix: ".",
    license: "GPL-3.0-only",
    changelog: "Release notes",
    security: "Security policy"
  }
};

export type Dictionary = typeof en;
