import type { Dictionary } from "./dictionary.en.ts";
import { reportZhCN } from "./report.zh-CN.ts";

/**
 * Simplified Chinese UI strings. Glossary, one term per concept:
 *
 * | English | 中文 | Note |
 * |---|---|---|
 * | session | 会话 | |
 * | agent | 代理 | The agent whose logs are read. Agent names (Claude Code, Codex, Grok) stay in English. |
 * | project | 项目 | The last folder of the working directory. |
 * | turn | 轮次 | One user prompt and what follows it. |
 * | request | 请求 | One model call. |
 * | token | Token | The k / M abbreviation is not translated. |
 * | duration | 时长 | |
 * | last active (column) | 最近活动 | |
 * | compaction | 上下文压缩 | "has compaction" is 含上下文压缩; short form 压缩 in paired labels. |
 * | context over time (shape) | 上下文变化 | |
 * | subagent | 子代理 | |
 * | failed tool call | 失败的工具调用 | |
 * | could not read | 无法读取 | |
 * | context | 上下文 | |
 * | prompt | 提示词 | The user's recorded text is never translated. |
 * | event | 事件 | |
 * | model saw | 模型所见 | |
 * | theme: follow system / light / dark | 跟随系统 / 浅色 / 深色 | |
 * | timeline | 时间线 | |
 * | lane | 泳道 | One agent's row in the timeline. |
 * | main agent | 主代理 | |
 * | slot | 槽位 | A part of the model's context (system prompt, tools, …). |
 * | shortened | 已截短 | Text the view cut; the full text loads on selection. |
 * | list cost | 目录价费用 | Recorded tokens at the price table's list prices; not the amount billed. |
 * | unpriced | 未计价 | A request without a cost. |
 * | report | 报告 | The static export of one session. |
 * | redacted | 已脱敏 | Home directory and credential patterns replaced. |
 *
 * Section labels keep normal case and tracking in Chinese (`:lang(en)` only uppercases English).
 */
export const zhCN = {
  common: {
    appName: "Estela",
    session: "会话",
    sessions: "会话",
    goToEvents: "转到事件列表",
    themeSystem: "跟随系统",
    themeLight: "浅色",
    themeDark: "深色",
    themeSwitch: "主题：{{ mode }}。切换到{{ next }}。",
    languageSwitch: "切换语言为 {{ lang }}",
    languageShort: "中",
    breadcrumb: "导航路径",
    untitledSession: "无标题会话",
    dash: "—",
    connectionLost: "与 Estela 服务的连接已断开。",
    reload: "重新加载",
    finishReason: "结束原因 {{ reason }}",
    openSession: "打开会话",
    couldNotRead: "无法读取",
    unknownFormatHint: "该代理可能更改了日志格式。请更新 Estela，或提交包含代理名称、版本和原因行的报告：",
    reportIssue: "在 GitHub 上报告",
    line: "第 {{ line }} 行",
    loading: "加载中…",
    nothingLeaves: "只读取本机的会话日志，数据不会离开这台机器",
    kinds: {
      user: "用户",
      request: "请求",
      tool: "工具",
      reasoning: "推理",
      reply: "回复",
      subagent: "子代理",
      system: "系统",
      hook: "钩子",
      compaction: "上下文压缩",
      unknown: "未知"
    }
  },
  workspace: {
    matchUnavailable: "此会话中已找不到匹配的事件。",
    couldNotOpen: "无法打开这个会话",
    noLog: "这个会话尚未在磁盘上写入日志。",
    back: "返回会话列表",
    retry: "重试",
    opening: "正在打开会话",
    bytesOf: "{{ read }} / {{ total }}",
    preparing: "正在生成视图…",
    errorAgent: "代理",
    errorFile: "文件",
    errorLine: "行",
    errorReason: "原因",
    duration: "时长",
    turn: "轮次",
    turns: "轮次",
    request: "请求",
    requests: "请求",
    tokensInOut: "输入 / 输出 Token",
    compaction: "上下文压缩",
    compactions: "上下文压缩",
    subagent: "子代理",
    subagents: "子代理",
    failedTool: "失败的工具调用",
    failedTools: "失败的工具调用",
    cappedNotice: "为了让视图保持在 12 MB 以内，长文本被截短到 {{ count }} 个字符。选中事件即可加载完整文本。",
    overBudget: "即使使用最短的文本长度，这个会话仍超过 12 MB 的视图预算，页面可能较慢。"
  },
  bottlenecks: {
    title: "瓶颈分析",
    tools: "工具调用",
    scope: "整个会话",
    empty: "未记录工具调用。",
    unnamed: "名称不可用",
    calls: "调用次数",
    paired: "已配对",
    failures: "失败",
    timed: "可计时",
    total: "总时长",
    average: "平均时长",
    slowest: "最慢调用",
    bytes: "输出量",
    largest: "最大输出",
    first: "{{ name }} 的首次调用",
    failure: "{{ name }} 的首次失败结果",
    slow: "{{ name }} 最慢的一次调用",
    large: "{{ name }} 最大的可见输出 · {{ size }}",
    basis:
      "失败率是已配对结果中标记为失败的比例。时长只计调用到结果之间的正时间差。输出量按可见内容的 UTF-8 字节数计算。",
    capped: "* 部分输出已截短，大小和排名仅依据可见字节。",
    unmatched: "表外另有 {{ count }} 条未配对结果，其中 {{ failed }} 条标记为失败。",
    peaks: "请求峰值",
    metric: "指标 / 模型",
    coverage: "有记录",
    peak: "峰值",
    more: "显示更多工具（还剩 {{ count }} 个）",
    noRequests: "未记录单次请求。",
    unpriced: "所有单次请求都无法计价。",
    aggregates: "已排除 {{ count }} 条轮次或会话汇总记录。",
    input: "输入 Token",
    output: "输出 Token",
    usd: "目录价费用",
    duration: "时长",
    missing: "— 表示不可用",
    noTarget: "该事件无法定位到唯一的行。",
    outputCoverage: "{{ value }} 来自 {{ total }} 条已配对结果中的 {{ count }} 条"
  },
  find: {
    label: "在会话中查找",
    matches: "匹配事件",
    count: "{{ count }} 个匹配事件",
    countOne: "1 个匹配事件",
    progress: "{{ index }} / {{ count }}",
    previous: "上一个匹配事件",
    next: "下一个匹配事件",
    close: "关闭搜索",
    shortened: "部分事件已截短，搜索不包含省略的文本。"
  },
  timeline: {
    title: "时间线",
    label:
      "请求、提示词、失败的工具调用和上下文压缩的时间线。拖动可选择时间范围；按住 Shift 点击请求可与选中的请求对比。",
    rangeSelected: "已选 {{ from }} – {{ to }} · {{ count }} 个事件",
    rangeAll: "{{ duration }} · {{ count }} 个事件",
    rangeAllUntimed: "{{ count }} 个事件",
    clear: "清除范围",
    legendRequest: "请求 · 高度 = 上下文 Token",
    legendPrompt: "用户提示词",
    legendTool: "工具",
    legendSubagent: "子代理",
    legendFailed: "失败的工具调用",
    legendCompaction: "上下文压缩",
    mainAgent: "主代理",
    contextTokens: "上下文 Token",
    compacted: "上下文压缩",
    moreCompactions: "+{{ count }}",
    compactionsLabel: "上下文压缩",
    compactionAt: "{{ label }}，位于 {{ time }}",
    rangeStart: "范围起点",
    rangeEnd: "范围终点",
    resize: "调整时间线高度",
    moreLanes: "另有 {{ count }} 条泳道",
    laneUnavailable: "{{ title }} · 日志不可用",
    laneUnavailableNote: "会话记录了这个子代理，但它的日志缺失或无法读取。"
  },
  ledger: {
    label: "事件",
    filterLabel: "显示",
    all: "全部事件",
    requests: "请求",
    tools: "工具",
    failures: "失败",
    dimHidden: "淡化模型已看不到的事件",
    dimHiddenCompact: "淡化隐藏",
    followLive: "实时",
    followPaused: "已暂停",
    followPauseHint: "正在实时跟踪更新 — 点击暂停",
    followResumeHint: "已暂停实时更新 — 点击继续",
    followError: "实时更新失败：{{ reason }}",
    layoutLabel: "布局",
    layoutTurns: "轮次",
    layoutLanes: "代理",
    turn: "第 {{ index }} 轮",
    beforePrompt: "首条提示词之前",
    hiddenBadge: "上下文压缩后模型已看不到",
    requestCount: "{{ count }} 个请求",
    requestCountOne: "1 个请求",
    eventCount: "{{ count }} 个事件",
    eventCountOne: "1 个事件",
    hooksFolded: "已折叠 {{ count }} 个钩子事件",
    autoCompacted: "自动上下文压缩",
    compacted: "上下文压缩",
    compactionTokens: "{{ pre }} → {{ post }} Token",
    leftView: "{{ count }} 个事件（#{{ from }}–#{{ to }}）已不在模型视野中",
    leftViewSingle: "{{ count }} 个事件（#{{ from }}）已不在模型视野中",
    leftViewOne: "1 个事件（#{{ from }}）已不在模型视野中",
    openLane: "展开泳道 →",
    closeLane: "收起泳道",
    expandRow: "展开 {{ label }}",
    collapseRow: "收起 {{ label }}",
    shortened: "已截短",
    exit: "退出码 {{ code }}",
    failed: "失败",
    inOut: "输入 {{ input }} · 输出 {{ output }}",
    noEvents: "这个范围内没有事件。"
  },
  inspector: {
    input: "输入",
    output: "输出",
    model: "模型所见",
    compare: "对比",
    raw: "原始记录",
    close: "关闭检查器",
    resize: "调整检查器宽度",
    copy: "复制",
    copied: "已复制",
    empty: "选择一个事件进行查看。",
    titles: {
      user: "用户提示词",
      request: "请求",
      tool: "工具调用",
      reasoning: "推理",
      reply: "回复",
      subagent: "子代理",
      system: "系统",
      hook: "钩子",
      compaction: "上下文压缩",
      unknown: "事件"
    },
    inTokens: "输入 {{ value }}",
    outTokens: "输出 {{ value }}",
    shortenedLoading: "视图中已截短，正在加载完整文本…",
    shortenedLoaded: "视图中已截短，下面是完整文本。",
    shortenedFailed: "视图中已截短，无法加载完整文本：{{ reason }}",
    noInput: "没有记录输入。",
    noOutput: "没有记录输出。",
    contextAtRequest: "此请求时的上下文",
    contextAtEvent: "此事件时的上下文",
    complete: "完整",
    partialOne: "部分 · 1 个槽位不可用",
    partialMany: "部分 · {{ count }} 个槽位不可用",
    notReconstructable: "不可用",
    tokens: "Token",
    wasEarlier: "上一个请求为 {{ value }}",
    noTokens: "这个事件没有记录 Token 数。",
    slots: {
      system: "系统提示词",
      tools: "工具",
      summary: "摘要",
      messages: "消息",
      currentTurn: "本轮"
    },
    slotPhrases: {
      system: "系统提示词",
      tools: "工具定义",
      summary: "压缩摘要",
      messages: "之前的消息",
      currentTurn: "本轮内容"
    },
    slotUnavailable: "不可用",
    slotRecordedAt: "记录于 #{{ ordinal }}",
    slotRecorded: "已记录",
    slotEmpty: "空",
    slotEvents: "{{ count }} 个事件",
    slotEventsOne: "1 个事件",
    recordedCounts: "已记录的 Token 数",
    fromInput: "请求输入 Token",
    fromPost: "压缩后 Token",
    allSlots: "全部槽位",
    unavailableNote: "这个会话的日志没有记录{{ slots }}，所以这些槽位显示为不可用，而不是猜测。",
    unavailableHereNote:
      "这个会话的日志只在此事件之后或其他泳道上记录了{{ slots }}，所以这些槽位在此处显示为不可用，而不是猜测。",
    listSeparator: "、",
    listJoin: "和",
    dropped: "被上下文压缩移除",
    droppedCount: "{{ count }} 个事件",
    droppedCountOne: "1 个事件",
    showAll: "显示全部 {{ count }} 个事件和替代它们的摘要",
    showFewer: "收起",
    andMore: "… 另有 {{ count }} 个",
    noneDropped: "此事件之前没有被上下文压缩移除的事件。",
    showAllText: "显示全部（{{ size }}）",
    label: "检查器",
    rawLoading: "正在加载原始记录…",
    rawUnavailable: "原始记录不可用：{{ reason }}",
    source: "源位置"
  },
  cost: {
    label: "目录价费用",
    unavailable: "不可用",
    unavailableShort: "费用不可用",
    partial: "{{ total }} 个请求中有 {{ unpriced }} 个未计价",
    partialShort: "{{ value }} · {{ count }} 个未计价",
    reasonCount: "{{ count }} × {{ reason }}",
    reasons: {
      "no-usage": "未记录用量",
      "incomplete-usage": "未记录输入或输出 Token",
      "no-model": "未记录模型",
      "no-price": "没有 {{ models }} 的价格"
    },
    moreModels: "{{ models }} 及另外 {{ count }} 个",
    basis:
      "按 {{ version }} 目录价计算已记录的 Token，Codex 的优先服务等级按其倍率计算。不是实际账单：订阅、折扣和代理自己记录的费用都未计入。",
    version: "LiteLLM {{ date }} · {{ commit }}",
    requestUnavailable: "费用不可用：{{ reason }}",
    input: "输入",
    cacheRead: "缓存读取",
    cacheWrite: "缓存写入",
    output: "输出",
    hitRate: "缓存命中 {{ value }}",
    share: "{{ label }} {{ value }}"
  },
  speed: {
    label: "输出速度（Beta）",
    basis:
      "Beta。只统计记录了单次请求耗时的模型调用，按输出 Token（含推理 Token）除以请求耗时计算，不含工具耗时；不记录单次请求耗时的代理不显示此项。"
  },
  compare: {
    open: "与另一个请求对比",
    with: "对比对象",
    previous: "上一个请求",
    beforeCompaction: "最近一次压缩之前",
    timelineHint: "或在时间线上按住 Shift 点击柱条",
    selectRequest: "选中一个请求，可将它的上下文与同一泳道的另一个请求对比。",
    noOther: "此泳道没有其他请求可供对比。",
    rejected: "这两个事件位于不同泳道。每个泳道是独立的对话，没有可对比的内容。",
    selected: "当前选中",
    noCount: "未记录",
    inputTokens: "输入 Token",
    tokensUnavailable: "两个请求并非都记录了输入 Token，因此不显示差值。",
    bySlot: "各槽位的变化",
    same: "相同",
    changed: "已变化",
    present: "有内容",
    toolsChangedNoNames: "已变化 · 未记录工具名称",
    noChange: "无变化",
    kept: "保留 {{ count }}",
    statusChange: "{{ before }} → {{ after }}",
    countsNote:
      "数量是事件数，不是 Token 数：日志每个请求只记录一个输入总数，不记录各槽位的大小。事件可以在槽位间移动，例如结束的轮次从“本轮”移到“消息”。",
    entered: "进入上下文",
    noneEntered: "没有事件进入上下文。",
    compacted: "被压缩隐藏",
    noneCompacted: "这两个请求之间没有压缩隐藏事件。",
    leftNote: "其中 {{ count }} 个曾在较早请求的上下文中。",
    showAll: "显示全部 {{ count }} 个"
  },
  report: reportZhCN
} satisfies Dictionary;
