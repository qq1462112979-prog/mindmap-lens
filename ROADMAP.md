# MindMap Lens — 阶段总结与后续迭代开发文档

> 本文档沉淀自 **MindMap Lens**（`mindmap-lens`）`v0.2.0` 发布后的阶段性总结，作为后续版本（`v0.3.0+`）规划、需求取舍与新对话窗口启动的参考基线。
>
> 项目工程铁律与协作规范请同步参阅 [AGENTS.md](./AGENTS.md)，历史变更记录见 [DEVLOG.md](./DEVLOG.md)。

---

## 1. 当前里程碑基线（截至 `v0.2.0`）

对照最初的 [MindMap-Studio-立项文档.md](./MindMap-Studio-立项文档.md)，第一阶段核心目标已全部落地并完成品牌独立与公开发布：

### 1.1 四层解耦架构现状

| 层级 | 目录 / 核心文件 | 已实现能力 |
| :--- | :--- | :--- |
| **数据契约与设置** | `src/types.ts`<br>`src/settings.ts` | 统一 `MindNode` / `MindSheet` 标准树结构；支持 `notePreferences` 单笔记偏好持久化及全局外观/间距/解析开关配置 |
| **纯离线解析层** | `src/parsers/zip.ts`<br>`src/parsers/xmind.ts`<br>`src/parsers/opml.ts`<br>`src/parsers/markdown.ts` | `.xmind`（Zen/2020+ JSON 与 XMind 8 XML + 内置缩略图，实测万级节点 `24 ms` 解析）；`.opml` / `.mm` 只读解析；`.md` 三种分层模式、`- ###` 混合写法兼容、`sourceLine` 映射与单行多链接提取 |
| **纯函数变换层** | `src/pipeline/transform.ts`<br>`src/utils/inlineMarkdown.ts` | 关键词 / `#tag` 过滤（保留祖先路径并兼容剥离格式符号后的纯文本匹配）、未完成待办过滤、最大深度截断、分支聚焦；同步无 DOM 行内 Markdown 分词与剥离 |
| **渲染与交互层** | `src/views/CanvasRenderer.ts`<br>`src/views/OutlineRenderer.ts`<br>`src/views/ControlsBar.ts`<br>`src/views/MindMapView.ts`<br>`src/views/MarkdownMindMapView.ts`<br>`src/views/editorHighlight.ts`<br>`src/views/inlineRenderer.ts`<br>`src/views/linkOpener.ts` | 按需懒加载 + `getBoundingClientRect()` 零遮挡排版；导图 / 大纲 / 缩略图切换；双向跳转与编辑器整行闪烁高亮；行内富文本渲染；协议级链接直达；键盘导航；4 套主题配色与自定义像素间距；纯本地 SVG / 2x PNG 导出 |

### 1.2 工程化与发布现状

- **质量验证**：`npm test`（`tests/run-tests.mjs`，7/7 用例）+ `npm run build`（`tsc` 类型检查 + `esbuild` 生产构建）+ 仓库内隔离测试库 `test-vault/`（已加入 `.gitignore`）。
- **分发方式**：GitHub 仓库已公开（`qq1462112979-prog/mindmap-lens`），已发布 `0.2.0` Release（附带 `main.js`、`manifest.json`、`styles.css`），支持通过 **BRAT** 安装与更新。

---

## 2. 迭代边界与克制原则（反膨胀红线）

后续所有新特性在立项前，必须先通过以下三项底线审查：

1. **不做重型自由画板编辑器**：坚持聚焦「阅读、预览、筛选、导航」，不引入 MarkMind Rich 模式类的自由拖拽改树、复杂富文本节点编辑器与状态双向冲突同步。
2. **保持万级节点懒加载性能**：禁止为了某个局部视觉效果而一次性创建未展开节点的 DOM；布局与测量继续遵守 [AGENTS.md](./AGENTS.md) 中的真实 DOM 测量铁律。
3. **100% 纯本地离线**：禁止任何云端 API、外网 CDN 资源或外部 `iframe`。

---

## 3. 未来迭代路线图（按优先级分档）

### 阶段 A · 短期体验打磨与传播准备（建议纳入 `v0.3.0` 候选，P1）

#### A1. 单文件阅读态记忆（折叠状态 + 视口缩放位置）
- **解决痛点**：阅读大型 `.xmind` 或长篇 `.md` 笔记时，切换标签页或重开文件后，节点折叠状态与画布缩放/平移位置会重置，需要重新展开定位。
- **涉及模块**：`src/types.ts`、`src/views/CanvasRenderer.ts`、`src/views/MindMapView.ts`、`src/views/MarkdownMindMapView.ts`。
- **设计思路**：
  - 在 `data.json`（或受限 LRU 缓存字段，例如保留最近 N 个文件）按文件路径记录 `collapsedIds` / `expandedIds`、缩放比 `scale` 与视口偏移；
  - 需要注意 Markdown 节点 ID 可能随内容增删变化，建议优先对 `.xmind`（稳定 `topicId`）直接记忆，`.md` 则可按标题路径签名做尽力恢复。
- **验收标准**：关闭并重新打开同一大型 `.xmind` 时，上次展开的路径与画布中心位置自动恢复；不显著增大 `data.json` 体积。

#### A2. 详情浮窗富文本与代码块/表格摘要增强
- **解决痛点**：导图节点卡片只适合承载短句，Markdown 中节点下的表格、多行代码块或列表细节目前多依赖原始正文或 `notes` 文本展示，阅读体验偏原始。
- **涉及模块**：`src/parsers/markdown.ts`、`src/views/CanvasRenderer.ts`、`styles.css`。
- **设计思路**：
  - 在保持节点卡片轻量的前提下，增强右下角节点详情浮窗（Inspector）的内容渲染能力（如调用 Obsidian 原生 `MarkdownRenderer.render` 或轻量安全渲染 `notes` 片段），避免把大块 DOM 塞进画布节点框。
- **验收标准**：点击包含代码块/多段备注的节点，详情浮窗可读性明显提升，且不影响画布排版性能。

#### A3. 公开文档完善与 Obsidian 官方市场上架预检（按需触发）
- **解决痛点**：目前需通过 BRAT 或手动拷贝安装；若希望全网用户直接在 Obsidian 社区插件市场搜到 `MindMap Lens`，需要向 `obsidianmd/obsidian-releases` 提交 PR。
- **涉及文件**：`manifest.json`、`README.md`、`src/parsers/zip.ts` / `src/views/linkOpener.ts`。
- **待办清单**：
  1. 在 `README.md` 补充真实导图预览截图或操作 GIF（可从 `test-vault` 脱敏场景截取）。
  2. 将 `manifest.json` 的 `description` 调整为**动词开头的动作陈述**（例如 `"View XMind and OPML mind maps and preview Markdown notes as interactive offline mind maps."`），控制在 250 字符内、无 emoji、句号结尾。
  3. 核验 `isDesktopOnly: false` 在移动端（iOS/Android）的真实兼容性：排查 `require("zlib")`、`electron` 或本地文件系统调用在非桌面端是否有安全降级，若暂不打算维护移动端体验，可实事求是改为 `isDesktopOnly: true`。

---

### 阶段 B · 中期效率深化与知识沉淀（P2）

#### B1. `.xmind` 一键转存为库内 Markdown 笔记
- **解决痛点**：外部阅读 `.xmind` 课件/资料后，常常希望把整张导图或某个聚焦分支沉淀为库内可双链、可检索的 `.md` 笔记。
- **涉及模块**：新增纯函数导出器（如 `src/utils/markdownExporter.ts`）、`src/views/MindMapView.ts`。
- **设计思路**：
  - 将 `MindSheet`（或 `focusNodeId` 对应的子树）按层级转换为 `标题 + 缩进列表` 格式的 Markdown 文本，保留链接、标签与备注；
  - 提供「导出为新 `.md` 笔记」或「复制到剪贴板」命令，严格保持单向转换，不改变导图视图的只读定位。
- **验收标准**：转存后的 `.md` 在 Obsidian 中打开后，用本插件自带的 Markdown 导图视图预览时层级结构与原 XMind 一致，且能通过 `npm test` 单元测试验证。

#### B2. XMind 原生元信息展示（图标标记 / 摘要 / 关系线）
- **解决痛点**：部分复杂 XMind 文件依赖优先级图标（`markers`）、分支汇总（Summary）或跨分支虚线关系（Relationship）表达语义。
- **涉及模块**：`src/types.ts`、`src/parsers/xmind.ts`、`src/views/CanvasRenderer.ts`、`styles.css`。
- **设计思路**：
  - 优先从轻量的 `markers`（优先级/进度徽章）与 `callout`/备注扩展字段入手；
  - Summary 与 Relationship 涉及跨子树几何连线，需在 `CanvasRenderer` 排版完成后的 SVG 层单独绘制，且仅连接两端均处于当前可见集合中的节点，避免破坏懒加载机制。

#### B3. 导出增强与画布导览小地图（Minimap）
- **解决痛点**：万级节点放大查看细节时容易迷失整体方位；导出分享时有时需要透明背景或仅导出局部。
- **涉及模块**：`src/views/CanvasRenderer.ts`、`styles.css`。
- **设计思路**：
  - 导出 SVG/PNG 时增加背景模式选项（主题底色 / 纯白 / 透明）及尊重当前聚焦子树；
  - 右下角增加可折叠迷你缩略图（仅基于已排版可见节点的矩形框快速绘制，不额外创建 DOM）。

---

### 阶段 C · 长期探索能力（P3）

1. **MOC 多笔记聚合导图**：允许围绕当前笔记及其一层 `[[双链]]` 子笔记的标题骨架，在纯本地按需拼接成跨笔记概览导图（需注意防循环引用与加载篇数上限）。
2. **极简待办写回（受控单点交互）**：在严格不引入画板编辑的前提下，仅探索“点击 Markdown 导图中的 `- [ ]` 待办徽章时，按 `sourceLine` 精确切换原笔记对应行的 `[ ]` / `[x]`”，每次写回前校验行内容防误改。
3. **更多只读格式扩展**：按实际需要基于 `MindSheet` 契约接入 `.km`（百度脑图 JSON）或 `.mmap` 等树状文件格式。

---

## 4. 新窗口迭代启动建议

当决定开始下一版本（如 `v0.3.0`）开发时，可按以下步骤推进：

1. **选定 1~2 个高内聚目标**（例如先做 `A1 阅读态记忆` + `B1 XMind 转存 Markdown`），避免单次范围过大。
2. **先跑基线确认**：执行 `npm test` 与 `npm run build` 确认当前主干健康。
3. **新对话启动提示词示例**：

```text
请先阅读 AGENTS.md、DEVLOG.md 与 ROADMAP.md，熟悉 MindMap Lens 当前架构与开发铁律。
本轮我们计划推进 ROADMAP.md 中的【填写目标编号，如 B1：.xmind 一键转存为 Markdown 笔记】，
请先给出详细设计方案、涉及的数据结构与边界情况，确认后再开始编码，并在完成后按规范测试、构建同步到 test-vault/ 及更新 DEVLOG.md。
```

