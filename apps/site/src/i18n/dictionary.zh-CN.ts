import type { Dictionary } from "./dictionary.en.ts";

// 产品名（Estela、Claude Code、模型所见）、命令、参数、路径和格式名与 README.zh-CN.md 保持一致。
// 统一术语：代理、主目录、Token、目录价费用。

export const zhCN = {
  meta: {
    title: "Estela — 本地代理会话检查器",
    description: "本地代理日志查看器：请求时间线、事件列表、单次请求上下文重建、目录价费用与会话对比。"
  },
  nav: {
    label: "主导航",
    skip: "跳到正文",
    features: "能力",
    demo: "演示",
    agents: "代理",
    privacy: "隐私",
    docs: "文档",
    language: "语言",
    footer: "页脚",
    themeToDark: "切换到深色主题",
    themeToLight: "切换到浅色主题"
  },
  hero: {
    eyebrow: "本地会话检查器",
    titleLead: "每次请求的模型所见，",
    titleTail: "从本机日志重建。",
    lead: "覆盖 18 种代理的请求时间线、事件列表、Token 用量、目录价费用与单次请求上下文重建。",
    copy: "复制命令",
    copied: "已复制",
    copyFailed: "复制失败，请手动复制。",
    demo: "在线演示",
    source: "GitHub",
    facts: ["Node.js 24+", "仅绑定 localhost", "只读日志", "GPL-3.0-only"],
    scene: {
      label: "会话时间线：每个请求一根按输入 Token 缩放的柱形，虚线标出上下文压缩边界，两条子代理泳道从主泳道分出。",
      sample: "示例会话",
      context: "单次请求输入 Token",
      compaction: "上下文压缩",
      lane: "子代理泳道",
      selected: "模型所见"
    }
  },
  answers: {
    eyebrow: "核心能力",
    title: "围绕规范事件序列的八个视图",
    items: [
      {
        id: "saw",
        title: "上下文重建",
        body: "任意请求的系统提示词、工具定义、可见消息与被压缩隐藏的事件。日志未记录的槽位保持不可用，不做估算。"
      },
      {
        id: "search",
        title: "会话浏览器与检索",
        body: "按最近活动排序的本机会话列表，支持按代理、项目与标记筛选，以及跨标题、提示词、回复、推理与工具结果的全文搜索。"
      },
      {
        id: "find",
        title: "会话内查找",
        body: "按 / 搜索已加载轮次与子代理，时间线同步标出命中位置；离线报告与 dsh 插件同样可用。"
      },
      {
        id: "compaction",
        title: "压缩边界与上下文对比",
        body: "时间线虚线标出压缩前后 Token 数，列出隐藏事件，并排对比两次请求的系统提示词、工具与消息变化。"
      },
      {
        id: "tokens",
        title: "Token 时间线与目录价费用",
        body: "按请求绘制输入 Token 柱形与提示词、失败、压缩标记，结合 LiteLLM 价格快照展示目录价费用与缓存占比；未计价请求单独标注，不记作 $0。"
      },
      {
        id: "bottlenecks",
        title: "工具与请求瓶颈",
        body: "按调用次数、失败次数、耗时与可见输出字节排序工具，支持直达失败结果与峰值请求。"
      },
      {
        id: "compare",
        title: "会话对比",
        body: "并排比较两次运行的目录价费用、Token、耗时、工具失败、请求峰值与主泳道输入增长。"
      },
      {
        id: "lanes",
        title: "子代理泳道与实时跟踪",
        body: "每个子代理独立时间线泳道，支持按轮次或按代理分组的事件列表，以及活跃会话的实时增量跟踪。"
      }
    ],
    // 图中的标题与数量为示例数据，非真实录制会话。
    figure: {
      system: "系统提示词",
      tools: "工具定义",
      messages: "可见消息",
      removed: "压缩隐藏",
      unavailable: "不可用",
      toolCount: "24 个工具",
      eventCount: "18 条事件",
      hiddenCount: "34 条事件",
      request: "请求",
      prompt: "提示词",
      failed: "失败的工具调用",
      main: "主代理",
      subagent: "子代理",
      searchQuery: "分页大小",
      searchHits: ["把分页大小改为 50", "从请求中读取分页大小"],
      openEvent: "打开事件",
      findProgress: "3 / 42",
      toolCalls: "工具调用",
      calls: "调用",
      failedCalls: "失败",
      totalTime: "总时长",
      toolRows: [
        { tool: "Bash", calls: "11", failed: "2", time: "24.8 秒" },
        { tool: "Read", calls: "10", failed: "0", time: "2 秒" },
        { tool: "Edit", calls: "9", failed: "1", time: "900 毫秒" }
      ],
      metric: "指标",
      change: "变化",
      compareRows: [
        { metric: "目录价费用", a: "$0.35", b: "$0.22", change: "−$0.13" },
        { metric: "输出 Token", a: "6,192", b: "3,619", change: "−2,573" },
        { metric: "输入 Token", a: "911,563", b: "609,723", change: "−301,840" }
      ]
    }
  },
  showcase: {
    eyebrow: "演示视频",
    title: "32 秒工作区演示",
    lead: "基于示例会话展示会话检索、压缩边界、模型所见、目录价费用、工具瓶颈与会话对比。",
    label: "Estela 演示视频：会话检索、压缩边界、模型所见、目录价费用、工具瓶颈与会话对比",
    meta: "1920 × 1080 · 60 fps · 含音频 · 英文深色界面演示"
  },
  demo: {
    eyebrow: "在线演示",
    title: "静态报告预览",
    lead: "由内置示例会话生成的单文件脱敏 index.html，无需服务端即可离线打开。",
    open: "新标签页打开",
    frame: "内置示例会话的 Estela 报告",
    small: "桌面端工作区预览。请在更宽的屏幕上查看或在新标签页打开。"
  },
  commands: {
    eyebrow: "命令行",
    title: "常用命令",
    lead: "在 localhost:7392 启动本地服务并自动索引会话，同时提供终端选择、静态报告导出与 stdio MCP。",
    rows: [
      { command: "npx @rivus/estela", what: "打开本地会话浏览器。" },
      { command: "npx @rivus/estela <path>", what: "打开指定路径的会话工作区。" },
      { command: "npx @rivus/estela --pick", what: "打开终端会话选择器。" },
      { command: "npx @rivus/estela build <path>", what: "生成单文件脱敏 index.html 报告。" },
      { command: "npx @rivus/estela mcp", what: "启动提供十个只读工具的 stdio MCP 服务。" }
    ]
  },
  elsewhere: {
    eyebrow: "集成与导出",
    title: "导出格式、MCP 与插件",
    items: [
      {
        name: "ATIF v1.8",
        command: "npx @rivus/estela export-atif <path>",
        body: "面向 Harbor 评测的 trajectory JSON，保留每步对应的规范事件 ID 与可选目录价费用。"
      },
      {
        name: "OTLP/JSON",
        command: "npx @rivus/estela export-otlp <path>",
        body: "携带 OpenTelemetry GenAI 属性的 ExportTraceServiceRequest，适配 Langfuse、LangSmith 与 Phoenix。"
      },
      {
        name: "MCP",
        command: "npx @rivus/estela mcp",
        body: "通过 stdio 提供十个只读工具，供代理检索历史会话、读取事件与费用并对比请求上下文。"
      },
      {
        name: "dsh 插件",
        command: "dsh plugin add @rivus/dsh-estela",
        body: "嵌入 DeepSeek Harness 网页端，在 Chat 与 Trajectory 旁直接打开当前会话工作区。"
      }
    ]
  },
  agents: {
    eyebrow: "支持的代理",
    title: "十八种代理，直接读取原生日志路径",
    lead: "各代理的主目录覆盖环境变量均生效。目录不存在时显示 0 个会话与检查路径；无法解析的文件报告路径、行号与原因。",
    grok: "Grok Build 与 Cline CLI 按轮次记录用量，DimCode 按结算记录用量；其余代理按请求记录。"
  },
  privacy: {
    eyebrow: "隐私",
    title: "本地处理与明确边界",
    items: [
      { title: "仅限本地", body: "解析与渲染全部在本机完成。开发服务默认绑定 localhost，不发送任何遥测数据。" },
      { title: "只读访问", body: "从不修改会话日志文件。浏览器 URL 仅携带不透明会话 ID，不暴露文件系统路径。" },
      {
        title: "规则脱敏",
        body: "主目录显示为 ~，已知格式的 API 密钥和令牌、私钥块以及 PASSWORD= 这类带名称凭据的值会被替换；未识别的机密仍会保留。"
      },
      {
        title: "报告始终脱敏",
        body: "无论 ESTELA_REDACT 取值如何，静态报告始终脱敏。分享前仍需检查提示词与文件片段。"
      },
      {
        title: "可清除索引",
        body: "仅当前用户可读写的本地索引（权限 0600）按原样缓存标题、路径、指标与提示词，并为每个会话缓存最多 32 KiB 脱敏正文。可用 --no-content-index 或 --no-index 跳过。"
      }
    ]
  },
  docs: {
    eyebrow: "文档",
    title: "指南与参考",
    links: [
      { id: "readme", label: "README", body: "概览、常用命令与支持代理。" },
      { id: "guide", label: "用户指南", body: "概念、工作区、导出、MCP、dsh 插件、隐私与排障。" },
      { id: "reference", label: "参考文档", body: "公共接口、MCP 工具与导出格式。" },
      { id: "architecture", label: "架构", body: "包分层、通信协议与运行时约束。" },
      { id: "design", label: "视觉设计", body: "界面、设计令牌与视觉编码规则。" },
      { id: "contributing", label: "贡献指南", body: "开发工作流、校验门禁与发布规则。" }
    ]
  },
  docsSidebar: {
    guide: "用户指南",
    reference: "参考文档",
    design: "视觉设计",
    fallbackNotice: "此页尚无中文译本，以下为英文原文。",
    loadErrorNotice: "此页中文版本未能加载。",
    retry: "重试"
  },
  footer: {
    wake: "Estela（西班牙语：航迹）——以只读方式检查代理留下的会话日志。",
    license: "GPL-3.0-only",
    changelog: "更新日志",
    security: "安全"
  }
} satisfies Dictionary;
