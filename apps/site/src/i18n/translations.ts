import { defineI18n } from "fumadocs-core/i18n";
import { uiTranslations } from "fumadocs-ui/i18n";

const docsUiZh = {
  "Ask AI(AI chat button)": "询问 AI",
  "Back to Home(404 page)": "返回首页",
  "Choose a language(language switcher)": "选择语言",
  "Choose a language(language switcher)(aria-label)": "选择语言",
  "Close Banner(banner)(aria-label)": "关闭横幅",
  "Close Search(search dialog)(aria-label)": "关闭搜索",
  "Close Sidebar(aria-label)": "关闭侧栏",
  "Close Sidebar(sidebar)(aria-label)": "关闭侧栏",
  "Close(image zoom)(aria-label)": "关闭",
  "Collapse Sidebar(sidebar)(aria-label)": "收起侧栏",
  "Copied Anchor Link(heading anchor)(aria-label)": "已复制标题链接",
  "Copied Link(accordion)(aria-label)": "已复制链接",
  "Copied Markdown(page actions)": "已复制 Markdown",
  "Copied Text(code block)(aria-label)": "已复制",
  "Copy Anchor Link(heading anchor)(aria-label)": "复制标题链接",
  "Copy Link(accordion)(aria-label)": "复制链接",
  "Copy Markdown(page actions)": "复制 Markdown",
  "Copy Text(code block)(aria-label)": "复制代码",
  "Dark(theme switcher)(aria-label)": "深色",
  "Default(type table)": "默认值",
  "Edit on GitHub(edit page)": "在 GitHub 上编辑",
  "Hide Sidebar(sidebar)": "隐藏侧栏",
  "Image Viewer(image zoom)(aria-label)": "图片查看",
  "Last updated on(page footer)": "更新于",
  "Layout Tab(layout tab trigger)": "布局",
  "Light(theme switcher)(aria-label)": "浅色",
  "Next Image(image zoom)(aria-label)": "下一张",
  "Next Page(pagination)": "下一页",
  "No Headings(table of contents)": "本页没有标题",
  "No results found(search dialog)": "没有找到结果",
  "On this page(table of contents)": "本页目录",
  "Open Search(search trigger)(aria-label)": "打开搜索",
  "Open Sidebar(sidebar)(aria-label)": "打开侧栏",
  "Open in ChatGPT(page actions)": "在 ChatGPT 中打开",
  "Open in Claude(page actions)": "在 Claude 中打开",
  "Open in Cursor(page actions)": "在 Cursor 中打开",
  "Open in GitHub(page actions)": "在 GitHub 中打开",
  "Open in Scira AI(page actions)": "在 Scira AI 中打开",
  "Open(page actions)": "打开",
  "Page Not Found(404 page)": "找不到页面",
  "Parameters(type table)": "参数",
  "Previous Image(image zoom)(aria-label)": "上一张",
  "Previous Page(pagination)": "上一页",
  "Prop(type table)": "属性",
  "Read {url}, I want to ask questions about it.(page actions)": "阅读 {url}，我想就此提问。",
  "Returns(type table)": "返回值",
  "Search failed(search dialog)": "搜索失败",
  "Search failed, showing results for {query}(search dialog)": "搜索失败，正在显示 {query} 的结果",
  "Search(search dialog)": "搜索",
  "Search(search trigger)": "搜索",
  "Show Sidebar(sidebar)": "显示侧栏",
  "System(theme switcher)(aria-label)": "跟随系统",
  "Table of Contents(inline table of contents)": "目录",
  "The page you are looking for might have been removed, had its name changed, or is temporarily unavailable.(404 page)":
    "你要找的页面可能已删除、已改名，或暂时无法访问。",
  "Toggle Menu(mobile menu)(aria-label)": "打开菜单",
  "Toggle Theme(theme switcher)(aria-label)": "切换主题",
  "Type(type table)": "类型",
  "View as Markdown(page actions)": "查看 Markdown"
} as const;

export const docsI18n = defineI18n({
  defaultLanguage: "en",
  languages: ["en", "zh-CN"],
  parser: "dot",
  hideLocale: "default-locale",
  fallbackLanguage: "en"
});

export const translations = docsI18n
  .translations()
  .extend(uiTranslations())
  .add({ en: { displayName: "English" }, "zh-CN": { displayName: "中文", ...docsUiZh } });
