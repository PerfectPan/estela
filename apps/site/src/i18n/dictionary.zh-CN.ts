import type { Dictionary } from "./dictionary.en.ts";

// 产品名（Estela、Claude Code、模型所见）、命令、参数、路径和格式名与 README.zh-CN.md 保持一致。
// 统一术语：代理、主目录、Token、目录价费用。

export const zhCN = {
  meta: {
    title: "Estela — 本地代理会话检查器",
    description: "检查本机代理会话日志：查看当次请求上下文、压缩移除的消息、Token 用量、目录价费用与会话对比。"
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
    title: "Estela",
    subtitle: "本地代理会话检查器",
    lead: "代理漏掉一条指令时，打开本机会话日志，选中当次请求，查看哪些消息仍在上下文中、哪些已被压缩移除。",
    copy: "复制命令",
    copyCommandLabel: "复制命令：",
    packageManagerLabel: "包管理器",
    copied: "已复制",
    copyFailed: "请选中命令后手动复制。",
    demo: "预览示例报告",
    source: "在 GitHub 查看源码",
    facts: ["需要 Node.js 24 或更高版本", "默认只监听 localhost，不发送遥测数据。", "只读会话日志"],
    scene: {
      label:
        "示例会话时间线：每个请求一根按输入 Token 缩放的柱形，第 22 与第 23 次请求之间以虚线标出上下文压缩边界，两条子代理泳道从主泳道分出。",
      sample: "示例会话",
      context: "每次请求的输入 Token 数",
      compaction: "上下文压缩",
      lane: "子代理泳道",
      selected: "当前选中",
      mainLane: "主代理",
      subagentLane: "子代理",
      previousMilestone: "上一个关键节点",
      nextMilestone: "下一个关键节点",
      playTimeline: "播放时间线",
      pauseTimeline: "暂停时间线",
      milestonesLabel: "时间线关键节点",
      milestoneLabels: ["起始请求", "子代理 1", "压缩前峰值", "压缩后请求", "子代理 2", "后续增长"]
    }
  },
  answers: {
    title: "这次会话里发生了什么？",
    items: [
      {
        id: "saw",
        title: "上下文重建",
        body: "选中一次请求，查看当时上下文里的消息。日志没有记录的内容会标为「不可用」。"
      },
      {
        id: "search",
        title: "会话浏览器与检索",
        body: "查找以前的会话。可以搜索标题、提示词，以及已索引的回复、推理和工具结果片段。"
      },
      {
        id: "find",
        title: "会话内查找",
        body: "在当前会话中查找文字。按 / 搜索已加载的事件，跳到匹配位置。"
      },
      {
        id: "compaction",
        title: "压缩边界与上下文对比",
        body: "时间线虚线标出压缩前后 Token 数，列出隐藏事件，并排对比两次请求的系统提示词、工具与消息变化。"
      },
      {
        id: "tokens",
        title: "Token 时间线与目录价费用",
        body: "按请求绘制输入 Token 柱形与提示词、失败、压缩标记，结合带版本的 LiteLLM 价格快照展示目录价费用与缓存占比；未计价请求单独标注，不记作 $0。"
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
      sawRecorded: "已记录槽位",
      sawAll: "显示不可用",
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
      searchHighlight: "高亮匹配",
      searchTop: "定位首条",
      openEvent: "打开事件",
      findProgress: ["第 1 处，共 3 处", "第 2 处，共 3 处", "第 3 处，共 3 处"],
      findNext: "下一处",
      compactionBefore: "压缩前",
      compactionAfter: "压缩后",
      tokensPeak: "峰值",
      tokensPost: "压缩后",
      toolCalls: "工具调用",
      calls: "调用",
      failedCalls: "失败",
      totalTime: "总时长",
      toolRows: [
        { tool: "Bash", calls: "11", failed: "2", failedCount: 2, time: "24.8 秒" },
        { tool: "Read", calls: "10", failed: "0", failedCount: 0, time: "2 秒" },
        { tool: "Edit", calls: "9", failed: "1", failedCount: 1, time: "900 毫秒" }
      ],
      metric: "指标",
      change: "变化",
      compareSnapshot: "LiteLLM 2026-11-23-e6573ba",
      compareForward: "A → B",
      compareReverse: "B → A",
      compareRows: [
        { metric: "目录价费用", a: "$0.35", b: "$0.22", change: "−$0.13", reverseChange: "+$0.13" },
        { metric: "输出 Token", a: "6,192", b: "3,619", change: "−2,573", reverseChange: "+2,573" },
        { metric: "输入 Token", a: "911,563", b: "609,723", change: "−301,840", reverseChange: "+301,840" }
      ],
      lanesTrace: "追踪分支",
      lanesAll: "全部泳道"
    }
  },
  showcase: {
    title: "观看会话检查演示（32 秒）",
    lead: "了解如何检查上下文、压缩边界、Token 用量、工具瓶颈与会话对比。",
    label: "Estela 演示视频：上下文检查、压缩边界、Token 用量、工具瓶颈与会话对比",
    meta: "从一次请求开始，查看请求上下文、压缩前后的变化，并比较两次会话。"
  },
  demo: {
    title: "查看示例会话",
    lead: "选中一次请求，查看当时的上下文。这份脱敏 HTML 报告也可以离线打开。",
    open: "在新标签页打开示例报告",
    frame: "Estela 示例会话的交互式报告",
    small: "在新标签页打开报告，即可查看请求详情。",
    outputLabel: "输出"
  },
  commands: {
    title: "在本机运行 Estela",
    lead: "在 localhost:7392 启动本地服务并自动索引会话，同时提供终端选择、静态报告导出与 stdio MCP。",
    pathHint: "将 path/to/session.jsonl 替换为你的日志路径。",
    rows: [
      { command: "npx @rivus/estela", what: "打开本地会话浏览器。" },
      { command: "npx @rivus/estela path/to/session.jsonl", what: "打开指定路径的会话日志。" },
      { command: "npx @rivus/estela --pick", what: "打开终端会话选择器。" },
      {
        command: "npx @rivus/estela build path/to/session.jsonl",
        what: "生成单文件脱敏 index.html 报告。"
      },
      { command: "npx @rivus/estela mcp", what: "启动提供十个只读工具的 stdio MCP 服务。" }
    ]
  },
  elsewhere: {
    title: "在其他工具中使用会话数据",
    items: [
      {
        id: "atif",
        name: "ATIF v1.8",
        commands: ["npx @rivus/estela export-atif path/to/session.jsonl"],
        body: "面向 Harbor 评测的 trajectory JSON，保留每步对应的规范事件 ID 与可选目录价费用。"
      },
      {
        id: "otlp",
        name: "OTLP/JSON",
        commands: ["npx @rivus/estela export-otlp path/to/session.jsonl"],
        body: "将 OpenTelemetry 追踪保存为 JSON 文件。导出指南介绍如何发送到你的后端。"
      },
      {
        id: "mcp",
        name: "MCP",
        linkLabel: "查看 MCP 配置指南",
        linkSplat: "guide/mcp",
        body: "通过 stdio 提供十个只读工具，供代理检索历史会话、读取事件与费用并对比请求上下文。"
      },
      {
        id: "dsh",
        name: "dsh 插件",
        commands: ["dsh plugin --profile web add @rivus/dsh-estela", "dsh web"],
        body: "在 DeepSeek Harness 网页端检查当前会话。"
      }
    ]
  },
  agents: {
    title: "支持的代理（18 种）",
    lead: "各代理的主目录覆盖环境变量均生效。目录不存在时显示 0 个会话与检查路径；读取失败时显示可用诊断信息。",
    matrixLink: "默认路径与记录限制",
    grok: "Grok Build 与 Cline CLI 按轮次记录用量，Cline CLI 只提供输入 Token 数。DimCode 的一次结算可能包含多次调用；其余代理按模型调用记录。"
  },
  privacy: {
    title: "哪些数据保存在本机？",
    items: [
      { title: "默认仅限本地", body: "本地服务默认只监听 localhost。Estela 不发送遥测数据。" },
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
        title: "本地索引控制",
        body: "仅当前用户可读写的索引（POSIX 权限 0600）按原样保存标题、路径和提示词。--no-content-index 跳过回复、推理和工具结果的索引，标题和提示词仍会保存。--no-index 停止读写索引。要清除已有索引，请先退出 Estela，再删除其缓存目录。"
      }
    ]
  },
  docs: {
    title: "指南与参考",
    links: [
      { id: "getting-started", splat: "guide/getting-started", label: "快速上手", body: "打开你的第一个本地会话。" },
      {
        id: "public-interface",
        splat: "reference/public-interface",
        label: "命令行参考",
        body: "查询命令、选项和退出码。"
      },
      {
        id: "mcp-tools",
        splat: "reference/mcp-tools",
        label: "MCP 工具",
        body: "查询工具参数和返回字段。"
      },
      {
        id: "export-formats",
        splat: "reference/export-formats",
        label: "导出格式",
        body: "查看会话数据如何映射到 ATIF 和 OpenTelemetry。"
      }
    ],
    contributingLabel: "在 GitHub 查看贡献指南（英文）"
  },
  docsSidebar: {
    guide: "用户指南",
    reference: "参考文档",
    fallbackNotice: "本页目前提供英文版。",
    loadErrorEn: "未能加载英文版。",
    loadErrorZh: "未能加载中文版。",
    loadErrorPage: "未能加载该页面。",
    retryEn: "重试加载英文版",
    retryZh: "重试加载中文版",
    retryPage: "重试"
  },
  footer: {
    wake: "Estela 在西班牙语中指船驶过水面留下的航迹。",
    builtWithPrefix: "本地 CLI 服务与 MCP 宿主基于 ",
    builtWithSuffix: " 构建。",
    license: "GPL-3.0-only",
    changelog: "版本记录",
    security: "安全政策"
  }
} satisfies Dictionary;
