import type { Locale } from "@/i18n/locale.ts";

const DOC_DESCRIPTIONS = new Map<string, Record<Locale, string>>([
  [
    "guide",
    {
      en: "Overview of the Estela user guide and recommended reading order from setup to troubleshooting.",
      "zh-CN": "Estela 用户指南总览，以及从安装上手到故障排查的推荐阅读顺序。"
    }
  ],
  [
    "guide/getting-started",
    {
      en: "Start Estela with npx, open a single session file, and browse or search recorded sessions locally.",
      "zh-CN": "通过 npx 启动 Estela、打开单个会话文件，并在本地浏览或搜索已记录的会话。"
    }
  ],
  [
    "guide/concepts",
    {
      en: "Definitions for sessions, events, requests, lanes, compaction, context reconstruction, and list cost.",
      "zh-CN": "解释会话、事件、请求、泳道、压缩、上下文重建和目录价成本等核心术语。"
    }
  ],
  [
    "guide/workspace",
    {
      en: "Navigate the timeline, event ledger, Model saw inspector, context diff, and session comparison views.",
      "zh-CN": "了解时间轴、事件账本、Model saw 检查器、上下文差异和会话对比视图的操作方式。"
    }
  ],
  [
    "guide/supported-agents",
    {
      en: "Native log paths, home-directory overrides, and usage-recording notes for all eighteen supported agents.",
      "zh-CN": "查看全部 18 种受支持代理的原生日志路径、目录环境变量覆盖及用量记录说明。"
    }
  ],
  [
    "guide/exports",
    {
      en: "Generate redacted single-file HTML reports, ATIF v1.8 trajectories, and OTLP/JSON trace exports.",
      "zh-CN": "生成已脱敏的单文件 HTML 报告、ATIF v1.8 轨迹以及 OTLP/JSON 追踪导出文件。"
    }
  ],
  [
    "guide/mcp",
    {
      en: "Configure the stdio MCP server and grant coding agents read-only access to past session logs.",
      "zh-CN": "配置 stdio MCP 服务器，让编码代理以只读方式查询历史会话日志。"
    }
  ],
  [
    "guide/dsh-plugin",
    {
      en: "Install and use the embedded Estela session tab inside DeepSeek Harness web without a separate server.",
      "zh-CN": "在 DeepSeek Harness 网页端安装并使用内嵌的 Estela 会话标签页，无需另启服务。"
    }
  ],
  [
    "guide/dim-plugin",
    {
      en: "Build, install, and inspect active or forked Dim branches inside Dim Web via the session-panel extension.",
      "zh-CN": "通过 session-panel 扩展在 Dim Web 中构建、安装并检查当前或分叉后的 Dim 分支。"
    }
  ],
  [
    "guide/privacy",
    {
      en: "Find out what Estela stores locally, what redaction removes, and how to delete the session index.",
      "zh-CN": "了解 Estela 在本机存储哪些数据、会脱敏哪些内容，以及如何删除会话索引。"
    }
  ],
  [
    "guide/troubleshooting",
    {
      en: "Common startup, indexing, log-parsing, and report issues alongside their exact diagnostic messages.",
      "zh-CN": "排查启动、索引、日志解析和报告导出中的常见问题及其对应报错信息。"
    }
  ],
  [
    "reference/public-interface",
    {
      en: "Compatibility guarantees, CLI flags, exit codes, environment variables, and semver boundaries.",
      "zh-CN": "列出命令行参数、退出码、环境变量、兼容性承诺与语义化版本边界。"
    }
  ],
  [
    "reference/mcp-tools",
    {
      en: "Strict input schemas, bounded JSON result fields, and error conventions for all ten MCP tools.",
      "zh-CN": "查阅全部十个 MCP 工具的严格输入 schema、受限 JSON 返回字段与错误约定。"
    }
  ],
  [
    "reference/export-formats",
    {
      en: "Field-by-field mapping from canonical Estela traces to ATIF v1.8 steps and OTLP/JSON GenAI spans.",
      "zh-CN": "查看 Estela 规范轨迹到 ATIF v1.8 步骤及 OTLP/JSON GenAI span 的逐字段映射。"
    }
  ]
]);

export function docDescription(slugKey: string, locale: Locale): string | undefined {
  return DOC_DESCRIPTIONS.get(slugKey)?.[locale];
}

export function syncDocumentMeta({ title, description }: { title: string; description: string }): void {
  document.title = title;
  const updates: [string, string][] = [
    ['meta[name="description"]', description],
    ['meta[property="og:title"]', title],
    ['meta[property="og:description"]', description],
    ['meta[name="twitter:title"]', title],
    ['meta[name="twitter:description"]', description]
  ];
  for (const [selector, content] of updates) {
    document.head.querySelector(selector)?.setAttribute("content", content);
  }
}
