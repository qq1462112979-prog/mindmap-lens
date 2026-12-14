# MindMap Studio 开发日志

## 2026-12-02 · 阶段一：本地 XMind 解析与按需懒加载渲染迁移

### 本阶段完成内容
1. **类型体系扩展（`src/types.ts`）**
   - 保留并复用标准内部树结构 `MindNode`，新增 `MindSheet`、`ParsedXMindResult`、`ViewMode` 类型，为后续 Markdown 解析与 Transform Pipeline 统一数据结构。
2. **纯 JS 轻量 ZIP 解析器（`src/parsers/zip.ts`）**
   - 迁移 `MiniZipReader`，基于 Central Directory 解析条目（兼容 Data Descriptor），支持 `STORED (0)` 与 `DEFLATE (8)`。
   - 桌面端优先调用 Node `zlib.inflateRawSync`，移动端/非 Node 环境自动降级到 Web `DecompressionStream("deflate-raw")`。
3. **XMind 多格式解析器（`src/parsers/xmind.ts`）**
   - 迁移 `parseXMindBuffer`，支持 XMind Zen/2020+（`content.json`）与 XMind 8（`content.xml`）。
   - 提取内置缩略图（`Thumbnails/thumbnail.png` / `.jpg`）并准确区分 `image/png` 与 `image/jpeg` MIME 类型。
4. **渲染器解耦（`src/views/`）**
   - `src/views/CanvasRenderer.ts`：按需懒加载可见树布局 + SVG 贝塞尔连线 + 拖拽平移 / 滚轮缩放 / 适应屏幕 + 节点详情浮窗（备注、链接、标签）。
   - `src/views/OutlineRenderer.ts`：树形大纲视图，支持折叠展开、点击复制节点文本、搜索高亮与平滑滚动定位。
   - `src/views/MindMapView.ts`：实现 `XMindFileView`（继承 Obsidian `FileView`），负责工具栏、多画布切换、视图模式切换（导图 / 大纲 / 缩略图）、`Ctrl+F` 跨折叠层级秒搜、逐层展开与收起。
5. **插件入口与样式（`src/main.ts`、`styles.css`）**
   - 在 `onload()` 中注册 `mindmap-studio-xmind` 视图与 `.xmind` 文件扩展名关联。
   - 迁移样式至 `styles.css`，统一使用 `mms-` 类名前缀以避免与旧版 `xmind-viewer` 冲突，适配 Obsidian 主题变量。

### 构建与验证结果
- **类型检查与生产构建**：`npm run build`（`tsc -noEmit -skipLibCheck && node esbuild.config.mjs production`）通过，产物已同步至 `e:\总布置笔记\.obsidian\plugins\mindmap-studio\`。
- **真实大文件解析实测**：使用 `e:\总布置笔记\40 参考资料\01 课件\总布置入门到精通教案-20260429.xmind` 测试 `parseXMindBuffer`，耗时 `24 ms`，成功解析 `1` 个画布（`思维导图`，`10448` 个节点）及 `225180 bytes` 的 `image/png` 缩略图。

### 使用与后续待办
- **测试库启用提示**：若 `e:\总布置笔记` 中仍启用了旧插件 `xmind-viewer`，请先在 Obsidian 设置中关闭 `xmind-viewer` 再启用 `MindMap Studio`，避免 `.xmind` 扩展名注册冲突。
- **下一阶段（阶段二）预告**：实现 `src/parsers/markdown.ts`（含混合语法兼容与 `sourceLine` 源码行号映射）、`src/pipeline/transform.ts` 筛选与分层管线，以及 Markdown 实时联动预览视图。


---

## 2026-12-02 · 阶段二：Markdown 实时导图预览、筛选管线与双向联动

### 本阶段完成内容
1. **Markdown 分层解析器（`src/parsers/markdown.ts`）**
   - 实现 `parseMarkdownToSheet`，支持 `mixed`（标题+列表混合）、`headings-only`（仅按标题）、`lists-only`（仅按列表缩进）三种分层模式。
   - 正确跳过开头 YAML Frontmatter 与围栏代码块内部结构；兼容 `- ### 发动机系统` 等装饰性标题混合写法（剥离装饰前缀但保留列表缩进层级）。
   - 提取待办状态（`- [ ]` / `- [x]`）、`#tag` 标签、链接及 `sourceLine` 源码行号。
2. **筛选与裁剪管线（`src/pipeline/transform.ts`）**
   - 实现纯函数式 `transformSheet`，支持局部根节点聚焦、关键词/标签过滤（自底向上保留命中节点及其祖先路径）、仅看未完成待办、隐藏正文备注及最大深度截断。
3. **渲染器能力扩展（`src/views/CanvasRenderer.ts`、`src/views/OutlineRenderer.ts`）**
   - 新增左右平衡导图布局（`balanced`，按子树高度贪心分配左右分支）与右侧树形布局（`right`）切换。
   - 新增连线风格切换（贝塞尔曲线 `bezier` / 直角折线 `orthogonal`）、动态节点字号（`--mms-node-font-size`）、待办徽标及“聚焦分支”快捷入口。
4. **Markdown 联动视图、设置页与命令注册（`src/views/MarkdownMindMapView.ts`、`src/settings.ts`、`src/main.ts`）**
   - 实现右侧联动预览视图：切换 `.md` 笔记自动跟随，编辑笔记 220ms 防抖刷新，点击导图/大纲节点跳回并滚动高亮 Markdown 编辑器对应行。
   - 顶部工具栏内置可折叠“筛选/样式”控制面板；新增左侧 Ribbon 图标、命令面板命令与插件设置页。

### 构建、实测与同步结果
- **类型检查与生产构建**：`npm run build` 通过。
- **真实 Markdown 文件实测**：
  - `e:\总布置笔记\10 汽车原理\汽车构成导图.md`：解析 `47` 节点，`动力系统 -> 发动机系统 -> 燃油车 -> 进气/排气系统` 层级与 `sourceLine: 21` 映射正确；筛选 `"涡轮增压"` 精确保留 `7` 个路径节点。
  - `e:\总布置笔记\20 总布置实务\07 面试方法\关键尺寸背诵.md`：正确跳过 YAML Frontmatter，解析 `105` 节点。
- **测试库同步**：`npm run sync` 已将最新 `main.js`（46469 bytes）、`manifest.json`、`styles.css`（10656 bytes）同步至 `e:\总布置笔记\.obsidian\plugins\mindmap-studio\`。

---

## 2026-12-02 · 阶段二体验修复：跳转行高亮与真实 DOM 尺寸精准排版

### 修复问题与根因
1. **Markdown 跳转行缺少高亮**：
   - 原先仅调用 `editor.setCursor` 且未获焦点，光标极难辨认。
   - 新增 [editorHighlight.ts](file:///f:/CustomTools/mindmap-studio/src/views/editorHighlight.ts)，通过 CodeMirror 6 `StateField` + `Decoration.line` 注入跨焦点整行闪烁高亮（`.cm-line.mms-editor-line-highlight`，2.4s 或编辑时自动清除），同时配合 `editor.setSelection` 选中整行文本。
2. **有子节点时下方节点框重叠 & 分支线起点未对齐 `+/-` 按钮**：
   - 根因：原先 `CanvasRenderer` 依赖字符宽度估算节点高度 `h` 并传给排版算法；遇到中英文混排、加粗或字体折行时，DOM 实际 `offsetHeight` 大于估算值，导致节点向下溢出撞进下方兄弟节点，同时 SVG 连线起点 `m.h / 2` 与按钮 `top: 50%` 错位。
   - 修复：重构 [CanvasRenderer.ts](file:///f:/CustomTools/mindmap-studio/src/views/CanvasRenderer.ts) 为「批量创建可见节点 DOM → 单次批量读取真实 `offsetWidth` / `offsetHeight` → 基于真实尺寸排版并锁死宽度 → 按真实垂直中心绘制 SVG 连线」；同时在 [styles.css](file:///f:/CustomTools/mindmap-studio/styles.css) 中为 `.mms-toggle-pill` 显式设置 `box-sizing: border-box`、`inline-flex` 居中及 `line-height: 1`，消除 Obsidian 主题默认按钮样式对 `+/-` 按钮垂直居中的干扰。

### 验证与同步
- `npm run build`（含 `tsc -noEmit -skipLibCheck`）通过，`npm run sync` 已将最新 `main.js`（47337 bytes）、`manifest.json`、`styles.css`（11321 bytes）同步至 `e:\总布置笔记\.obsidian\plugins\mindmap-studio\`。

---

## 2026-12-02 · 排版亚像素舍入 Bug 根治 & 节点最大宽度配置

### 根因定位与修复
1. **短文本莫名换行与上下节点遮挡**：
   - 根因：`el.offsetWidth` 返回整数像素（如真实内容需 `112.4px` 时取整为 `112px`），写回 `el.style.width = "112px"` 后少了 `0.4px`，导致浏览器在测量完成之后二次重排把最后一个字挤到第二行（例如 `总布置实 / 务`、`SAE / J1100`、`各项目校核方 / 法`），真实高度瞬间比测量高度多出一行并向下遮挡下方节点。
   - 修复：在 [CanvasRenderer.ts](file:///f:/CustomTools/mindmap-studio/src/views/CanvasRenderer.ts) 中改用 `getBoundingClientRect()` 精确浮点宽高向上取整（`Math.ceil`），且**不再将固定 `width` 写回节点 DOM**，保留 CSS `width: max-content` 自适应，确保测量与最终显示宽度 100% 一致；并将 [styles.css](file:///f:/CustomTools/mindmap-studio/styles.css) 的 `word-break: break-word` 调整为 `overflow-wrap: break-word`，避免短语被无故拆字。
2. **新增“节点框最大宽度”设置项**：
   - 在 [types.ts](file:///f:/CustomTools/mindmap-studio/src/types.ts)、[settings.ts](file:///f:/CustomTools/mindmap-studio/src/settings.ts) 中新增 `nodeMaxWidth`（默认 `320px`，范围 `200~600px`），通过 `--mms-node-max-width` 注入画布。

### 构建与同步
- `npm run build` 零错误通过，`npm run sync` 已将最新 `main.js`（47975 bytes）、`manifest.json`、`styles.css`（11391 bytes）同步至 `e:\总布置笔记\.obsidian\plugins\mindmap-studio\`。

---

## 2026-12-02 · 节点内链接优化与项目规范落地

### 本次完成内容
1. **统一链接打开器（`src/views/linkOpener.ts`）**
   - 实现 `openMindNodeLink`，支持按协议智能分发：
     - `xmind:#<topicId>`：画布内定位并居中跳转到对应节点；
     - `[[wikilink]]` / `obsidian://open`：调用 Obsidian `openLinkText` 打开库内笔记；
     - `.xlsx` / `.pdf` 等库内非笔记附件：通过 `metadataCache` 解析后调用 `openWithDefaultApp` 用系统默认程序打开；
     - `http(s)://` / `file://`：浏览器或 Electron `shell.openExternal` 安全打开。
2. **Markdown 链接/标签解析顺序修复（`src/parsers/markdown.ts`）**
   - 调整为先提取 `[text](url)`、`[[wikilink|alias]]` 或裸 URL，再从剩余可读文本提取 `#tag`，解决 URL 内 `#anchor` 被误识别为标签的隐患。
3. **导图与大纲交互升级（`CanvasRenderer.ts`、`OutlineRenderer.ts`、`styles.css`）**
   - 将导图卡片上的静态 `链接` 标签升级为可点击的 `↗ 链接` 按钮，悬停显示完整地址，点击直接打开（不触发拖拽）。
   - 大纲视图同步增加 `↗ 链接` 直达按钮；详情浮窗内链接同样接入统一分发器。
4. **项目工程规范落地（`AGENTS.md`）**
   - 明确项目边界、目录契约、DOM 排版铁律、构建同步红线及 Git 自动触发提交的安全规范。

### 验证与同步
- `npm run build`（含 `tsc -noEmit -skipLibCheck`）通过；Markdown 链接与 `#tag` 混合解析脚本实测通过。
- `npm run sync` 已将最新 `main.js`（50224 bytes）、`manifest.json`（273 bytes）、`styles.css`（12146 bytes）同步至 `e:\总布置笔记\.obsidian\plugins\mindmap-studio\`。

---

## 2026-12-02 · 阶段三：单笔记偏好记忆、键盘导航、配色间距与本地导出 SVG/PNG

### 本阶段完成内容
1. **单笔记视图偏好持久化（`types.ts`、`main.ts`、`MarkdownMindMapView.ts`）**
   - 在 `data.json` 中按笔记路径保存 `splitMode`、`layoutDirection`、`lineStyle`、`nodeSpacing`、`colorTheme`、`maxDepth`、`hideNotes`、`onlyUncheckedTodo`（上限 200 条），切换笔记后自动恢复专属配置。
   - 修复 `loadSettings` 浅拷贝嵌套对象引用的潜在隐患。
2. **导图键盘快捷导航（`CanvasRenderer.ts`）**
   - 画布获得焦点后支持 `ArrowUp`/`ArrowDown` 切换同级兄弟节点、`ArrowLeft`/`ArrowRight` 进入子级或退回父级（自动镜像适配左右平衡导图的左侧分支）、`Space`/`Enter` 展开或折叠当前节点，并自动平移确保选中节点处于视口内。
3. **多套配色方案与节点间距（`settings.ts`、`styles.css`、`CanvasRenderer.ts`）**
   - 新增 3 档节点间距（紧凑 / 标准 / 宽松）与 4 套配色方案（跟随 Obsidian 主题 / 深海蓝青 / 松林绿意 / 暖阳琥珀）。
4. **纯本地导出 SVG / PNG（`CanvasRenderer.ts`、`MindMapView.ts`、`MarkdownMindMapView.ts`）**
   - 读取当前节点与连线的真实计算样式，纯本地生成自包含 `<svg>` 文件或 2x 高清 `.png` 图片并触发下载，无需任何外网依赖。

### 构建与同步结果
- `npm run build`（含 `tsc -noEmit -skipLibCheck`）通过；`npm run sync` 已将 `main.js`（62464 bytes）、`manifest.json`（273 bytes）、`styles.css`（13404 bytes）同步至 `e:\总布置笔记\.obsidian\plugins\mindmap-studio\`。

---

## 2026-12-02 · 体验细化：外置展开按钮、第 2 层专属样式、自定义间距与分隔符过滤

### 本次完成内容
1. **外置展开/折叠按钮（`styles.css`）**
   - 将 `.mms-toggle-pill` 改为紧贴节点框外侧 `4px`（`left: calc(100% + 4px)` / `right: calc(100% + 4px)`），尺寸扩大至 `24px × 22px`，彻底避免按钮侵入节点内部遮挡文字，同时提升鼠标点击手感。
2. **专属样式拓展至第 2 层（`styles.css`、`CanvasRenderer.ts`）**
   - 为 `.mms-node.depth-2` 增加柔和底纹、`500` 字重与 `2.5px` 主题色左边框，适配 `obsidian`/`ocean`/`forest`/`sunset` 配色及 SVG/PNG 导出。
3. **自定义横向/纵向像素间距（`types.ts`、`settings.ts`、`CanvasRenderer.ts`、`MarkdownMindMapView.ts`）**
   - 设置页新增 `横向层距（44~160px）` 与 `纵向节点间距（8~64px）` 两个滑块，支持 `custom` 自定义像素模式并同步至控制面板。
4. **Markdown 分隔符过滤（`src/parsers/markdown.ts`）**
   - 过滤水平分割线（`---`、`***`、`___`）及 HTML 注释（`<!-- ... -->`），避免误识别为节点正文备注。

### 构建、实测与同步
- `npm run build` 零错误通过；分隔符过滤脚本实测通过；`npm run sync` 已将 `main.js`（64270 bytes）、`manifest.json`（273 bytes）、`styles.css`（13912 bytes）同步至 `e:\总布置笔记\.obsidian\plugins\mindmap-studio\`。

---

## 2026-12-02 · 精简导图卡片备注标记与过滤 Markdown 图片嵌入行

### 本次完成内容
1. **卡片备注标记默认精简（`types.ts`、`settings.ts`、`CanvasRenderer.ts`）**
   - 新增设置项 `showNoteBadge`（默认 `false`）：导图节点卡片默认不再显示 `备注` 灰标签，点击带备注/正文的节点仍可在右下角详情浮窗查看完整内容；若在设置中开启，悬停标记支持预览前 120 字摘要。
2. **过滤 Markdown 独立图片嵌入行（`src/parsers/markdown.ts`）**
   - 解析器跳过单独的 `![[...]]` 与 `![alt](...)` 图片行，避免被当作纯文本备注。

### 构建、实测与同步
- `npm run build` 零错误通过；图片嵌入行过滤实测通过；`npm run sync` 已将 `main.js`（65022 bytes）、`manifest.json`（273 bytes）、`styles.css`（13912 bytes）同步至 `e:\总布置笔记\.obsidian\plugins\mindmap-studio\`。

---

## 2026-12-02 · 阶段四：全功能闭环、格式扩展与自动化测试集

### 本阶段完成内容
1. **共享控制面板与 XMind 视图筛选能力补齐（`src/views/ControlsBar.ts`、`src/views/MindMapView.ts`）**
   - 抽取共享 `renderControlsBar` 组件，XMind / OPML / MM 视图同步接入关键词/`#标签` 筛选、最大深度截断、分支聚焦、布局/连线/间距/配色实时切换。
   - 双视图工具栏新增「展开到 1/2/3/全部层级」下拉与 `Ctrl+0` 适应屏幕快捷键。
2. **编辑器 → 导图反向同步定位（`src/main.ts`、`src/views/MarkdownMindMapView.ts`）**
   - 新增命令 `在导图中定位当前光标所在行` 及 Markdown 编辑器右键菜单「在导图中定位此行」，自动匹配最近源码行对应的节点并展开居中选中。
3. **单行多链接与 OPML / FreeMind `.mm` 解析扩展（`src/types.ts`、`src/parsers/markdown.ts`、`src/parsers/opml.ts`、`src/views/CanvasRenderer.ts`、`src/settings.ts`）**
   - `MindNode` 新增 `links?: MindLink[]` 保留单行全部链接，详情浮窗逐条展示可点链接。
   - 新增 `parseOpmlOrMmToSheet` 支持 `.opml` 与 `.mm` 离线只读浏览，并在设置页提供扩展名关联开关。
4. **自动化测试集与使用文档（`tests/run-tests.mjs`、`package.json`、`README.md`、`AGENTS.md`）**
   - 新增基于 `node:test` 的零依赖测试脚本 `npm test`，覆盖 `MiniZipReader`、`parseXMindBuffer`、`parseMarkdownToSheet`、`transformSheet` 与 `parseOpmlOrMmToSheet`。

### 验证与同步结果
- `npm test`：5/5 用例全部通过。
- `npm run build`（含 `tsc -noEmit -skipLibCheck`）：零错误通过。
- `npm run sync`：已将 `main.js`（74352 bytes）、`manifest.json`、`styles.css`（13912 bytes）同步至 `e:\总布置笔记\.obsidian\plugins\mindmap-studio\`。

---

## 2026-12-02 · v0.1.0 定版准备

### 本次完成内容
1. **Obsidian 插件发版文件补全**
   - 新增 [versions.json](file:///f:/CustomTools/mindmap-studio/versions.json)（映射 `"0.1.0": "1.5.0"`）与 [LICENSE](file:///f:/CustomTools/mindmap-studio/LICENSE)（MIT）。
2. **工作区清理**
   - 还原 `README.md`、`src/parsers/opml.ts`、`src/views/ControlsBar.ts` 的无意义末尾空行改动。

---

## 2026-12-02 · 品牌与插件 ID 统一更名为 MindMap Lens（`mindmap-lens`）

### 更名原因与变更范围
- 原名 `mindmap-studio` 在 GitHub 已有同名及相近命名仓库，为避免公开冲突，彻底更名为 **MindMap Lens**（`mindmap-lens`）。
- 同步更新 [manifest.json](file:///f:/CustomTools/mindmap-studio/manifest.json)、[package.json](file:///f:/CustomTools/mindmap-studio/package.json)、[package-lock.json](file:///f:/CustomTools/mindmap-studio/package-lock.json)、视图类型 ID（`mindmap-lens-xmind` / `mindmap-lens-markdown`）、设置页与日志文案、[sync-to-vault.mjs](file:///f:/CustomTools/mindmap-studio/scripts/sync-to-vault.mjs)、[README.md](file:///f:/CustomTools/mindmap-studio/README.md) 及 [AGENTS.md](file:///f:/CustomTools/mindmap-studio/AGENTS.md)。
- 内部 CSS 类名前缀保持 `mms-` 不变，避免大规模选择器改动引入样式回归；测试库同步迁徙 `data.json` 与 `community-plugins.json` 启用项至 `mindmap-lens`。

---

## 2026-12-02 · 节点与大纲行内 Markdown 富文本渲染

### 本次完成内容
1. **同步行内 Markdown 解析与渲染（`src/utils/inlineMarkdown.ts`、`src/views/inlineRenderer.ts`）**
   - 实现零异步、无 DOM 依赖的 `tokenizeInlineMarkdown` 与 `stripInlineMarkdown`，支持 `**加粗**`/`__加粗__`、`*斜体*`/`_斜体_`、`***粗斜体***`、`~~删除线~~`、`` `行内代码` ``、`==高亮==` 及标点转义，兼容下划线词内保留（如 `my_var_name`）、乘号表达式与 Windows 路径。
   - 新增 `renderInlineMarkdown` 同步构建语义标签 DOM（`<strong>`/`<em>`/`<del>`/`<code>`/`<mark>`），确保在 `CanvasRenderer` 批量读取 `getBoundingClientRect()` 前已完成排版尺寸生效，不破坏零遮挡布局。
2. **渲染、搜索与导出全链路适配（`CanvasRenderer.ts`、`OutlineRenderer.ts`、`transform.ts`、`MarkdownMindMapView.ts`、`MindMapView.ts`）**
   - 导图节点卡片、右下角详情浮窗标题与大纲视图同步渲染行内富文本；大纲复制、定位提示与聚焦横幅剥离格式符号显示可读纯文本。
   - 搜索与关键词筛选管线同时匹配原文及剥离格式符号后的纯文本（例如搜索 `"重点内容"` 可命中 `**重点**内容`）。
   - SVG/PNG 导出改用 `wrapStyledLines` 与分段 `<tspan>`，保留粗体、斜体、删除线与等宽代码字体且不残留 `**` 源码字符。
3. **样式与对比度适配（`styles.css`）**
   - 保留 `depth-0`（`700`）与 `depth-1`（`600`）既有层级字重预设，在 `depth >= 2` 体现局部加粗差异，同时在全部层级体现斜体、删除线、行内代码与高亮样式，并为 `depth-0` 实心主题底色覆写 `code`/`mark` 半透明对比底色。

### 验证与同步结果
- `npm test`：7/7 用例全部通过。
- `npm run build`（含 `tsc -noEmit -skipLibCheck`）与 `npm run sync` 通过，产物已同步至 `e:\总布置笔记\.obsidian\plugins\mindmap-lens\`。

---

## 2026-12-02 · v0.2.0 发版与独立测试库 `test-vault` 隔离

### 本次完成内容
1. **仓库内独立测试库与同步隔离（`.gitignore`、`scripts/sync-to-vault.mjs`、`AGENTS.md`）**
   - 在仓库根目录创建独立 Obsidian 测试库 `test-vault/` 并加入 `.gitignore`，放入脱敏/测试用 `.md`、`.xmind` 与 `.opml` 文档，避免日常开发构建污染个人主力笔记库。
   - `scripts/sync-to-vault.mjs` 默认同步目标切换为 `test-vault/.obsidian/plugins/mindmap-lens/`（仍保留 `OBSIDIAN_PLUGIN_DIR` 环境变量覆盖）。
2. **v0.2.0 版本定版与公开发布准备（`manifest.json`、`package.json`、`package-lock.json`、`versions.json`、`README.md`）**
   - 版本号升级至 `0.2.0`，在 `versions.json` 补全 `"0.2.0": "1.5.0"`，并在 `README.md` 补充 BRAT 与 Release 手动安装/更新指引。

---

## 2026-12-02 · A1：单文件阅读态记忆（折叠状态 + 视口缩放位置）

### 本次完成内容
1. **阅读态数据结构与路径签名工具（`src/types.ts`、`src/utils/readingState.ts`）**
   - 新增 `ViewportState`、`SheetReadingState`、`FileReadingState` 类型并在 `settings.readingStates` 中持久化（按最近更新时间戳保留最多 100 个文件，单画布展开节点上限 2000 条防膨胀）。
   - `.xmind` 采用稳定的原生 `topic.id`（`keyMode: "id"`）；`.md` / `.opml` / `.mm` 采用剥离行内格式的“标题路径签名 + 同名兄弟序号”映射（`keyMode: "path"`），同时兼容 Markdown 实时编辑导致的行号/ID 漂移。
2. **画布视口读写与视图集成（`src/main.ts`、`src/views/CanvasRenderer.ts`、`src/views/MindMapView.ts`、`src/views/MarkdownMindMapView.ts`）**
   - `CanvasRenderer` 新增 `getViewportState` / `setViewportState` 与 `onViewportChange` 回调；缩放、拖拽、键盘自动滚动与居中定位后 400ms 防抖保存，切换文件/切换画布/关闭视图前立即刷盘。
   - `.xmind` 多画布同步记忆上次 `sheetIdx`；筛选、未完成待办过滤或分支聚焦等临时视图状态下不覆写完整展开集合。

### 验证与同步结果
- `npm test`：8/8 用例全部通过（新增 `readingState` 行号漂移恢复、同名兄弟消歧与视口校验测试）。
- `npm run build` 与 `npm run sync` 通过，已同步至 `test-vault/.obsidian/plugins/mindmap-lens/`（`main.js` 84672 bytes）。

---

## 2026-12-02 · A2：详情浮窗富文本与代码块/表格摘要增强

### 本次完成内容
1. **Markdown 备注结构保真（`src/parsers/markdown.ts`）**
   - 保留引用行 `> ` 前缀（含 Obsidian Callout 语法）、表格行及备注内部空行分段（`pendingNoteBlank` 延迟插入 `\n\n`，避免末尾多出空行）。
2. **详情浮窗原生 Markdown 渲染与生命周期管理（`src/views/CanvasRenderer.ts`、`src/views/MindMapView.ts`、`src/views/MarkdownMindMapView.ts`）**
   - `CanvasRenderOptions` 透传 `app` 与 `sourcePath`，在 `.mms-inspector-notes` 中调用 Obsidian 原生 `MarkdownRenderer.render` 渲染代码块、表格、引用块、列表与行内样式；通过独立 `inspectorComponent` 在切换节点/重绘/销毁时统一 `unload()`，防止内存泄漏。
   - 拦截浮窗内 `[[双链]]` 与外部链接点击并交由 `onOpenLink` 统一处理；拦截浮窗 `wheel` 与 `pointerdown` 事件冒泡，解决长备注滚动时误缩放画布的问题。
3. **浮窗样式适配（`styles.css`）**
   - 放宽浮窗可用宽高上限（`min(380px, calc(100% - 28px))` × `300px`），补充 `pre`/`code` 横向滚动、`table` 边框与紧凑内边距及 `blockquote` 样式。

### 验证与同步结果
- `npm test`：9/9 用例全部通过（新增引用/Callout、表格、段落空行与代码块备注保真测试）。
- `npm run build` 与 `npm run sync` 通过，已同步至 `test-vault/.obsidian/plugins/mindmap-lens/`。

---

## 2026-12-02 · B1：`.xmind` 一键转存为库内 Markdown 笔记

### 本次完成内容
1. **纯函数 Markdown 导出器（`src/utils/markdownExporter.ts`）**
   - 新增 `exportSheetToMarkdown`，按 `0..2` 级转 `#`/`##`/`###` 标题、`>=3` 级转两空格缩进列表输出，与 `parseMarkdownToSheet` `mixed` 模式对齐。
   - 保留 `[[wikilink]]`、外部链接、`#tag` 标签、待办状态与节点备注（对备注中非代码块的 `#`/`-`/`---` 等结构性前缀自动转为 `> ` 引用块，防止回读拆节点）。
2. **XMind / OPML / MM 视图集成（`src/views/MindMapView.ts`）**
   - 工具栏新增 `转存MD` 按钮及菜单：「转存为新 Markdown 笔记」（同级目录自动去重命名并在新标签页打开，支持局部聚焦分支与筛选态转存）与「复制为 Markdown」。

### 验证与同步结果
- `npm test`：10/10 用例全部通过（新增 XMind → `exportSheetToMarkdown` → `parseMarkdownToSheet` 全树及聚焦子树往返一致性测试）。
- `npm run build` 与 `npm run sync` 通过，已同步至 `test-vault/.obsidian/plugins/mindmap-lens/`。

---

## 2026-12-02 · C1：MOC 多笔记聚合导图

### 本次完成内容
1. **类型与纯函数管线适配（`src/types.ts`、`src/pipeline/transform.ts`）**
   - `MindNode` 新增 `sourceFilePath?: string` 并在 `transformSheet` 深拷贝时保留；`NoteViewPreferences` 新增 `mocAggregate?: boolean`。
2. **MOC 聚合纯函数引擎（`src/utils/mocAggregator.ts`）**
   - 新增 `aggregateMocSheet`，扫描当前笔记节点中的 `[[双链]]`（支持 `#小节` 与 `|别名` 剥离），仅按一层深度拼接子笔记 `headings-only` 标题骨架（默认上限 20 篇、每篇最多 2 级骨架与 40 节点），内置 `visitedPaths` 防自引用与防环去重。
3. **控制面板与视图集成（`src/views/ControlsBar.ts`、`src/views/MarkdownMindMapView.ts`、`src/views/MindMapView.ts`）**
   - 控制面板新增「聚合双链 (MOC)」开关，头部徽标展示已聚合子笔记数；点击子笔记骨架节点可打开对应子笔记并高亮行号，同时通过 `suppressFollowPath` 避免触发 `file-open` 导致 MOC 视图误切走；使用 `rebuildSeq` 防止快速编辑异步竞态覆盖。

### 验证与同步结果
- `npm test`：11/11 用例全部通过（新增 MOC 一层骨架聚合、防自引用/重复与篇数上限测试）。
- `npm run build` 与 `npm run sync` 通过，已同步至 `test-vault/.obsidian/plugins/mindmap-lens/`。

---

## 2026-12-02 · C1 增强：外部聚合节点视觉区分与 MOC 全局默认配置

### 本次完成内容
1. **MOC 全局默认开关与可配置上限（`src/types.ts`、`src/settings.ts`、`src/views/ControlsBar.ts`、`src/views/MarkdownMindMapView.ts`）**
   - 设置页新增「MOC 多笔记聚合」分组：`defaultMocAggregate`（默认 `false`）、`mocMaxLinkedNotes`（5~50，默认 20）、`mocMaxSubDepth`（1~4，默认 2）、`mocMaxSubNodesPerNote`（10~100，默认 40）。
   - `MarkdownMindMapView` 新增 `mocAggregateOverridden` 标记：未显式调整过 MOC 开关的笔记自动跟随全局默认值，手动勾选/取消后保留单篇偏好覆盖。
2. **外部子笔记节点视觉区分（`src/utils/mocAggregator.ts`、`src/views/CanvasRenderer.ts`、`src/views/OutlineRenderer.ts`、`styles.css`）**
   - 导图卡片中 `sourceFilePath` 节点增加虚线边框类 `.mms-node-external` 与来源标签 `.mms-meta-external`（`↗ 子笔记名`），详情浮窗及大纲视图同步展示来源标记。

### 验证与同步结果
- `npm test`：11/11 用例全部通过（新增 `formatExternalSourceName` 路径提取断言）。
- `npm run build` 与 `npm run sync` 通过，已同步至 `test-vault/.obsidian/plugins/mindmap-lens/`。

---

## 2026-12-02 · C2：极简待办写回、待办样式与设置页排版重构（含 MOC 深度实时生效修复）

### 本次完成内容
1. **修复 MOC 深度等全局设置修改后不实时生效的问题（`src/main.ts`、`src/settings.ts`、`src/views/MarkdownMindMapView.ts`、`src/views/MindMapView.ts`）**
   - 根因：设置页保存配置后未通知已打开的导图视图重建树，且扩大 `mocMaxSubDepth` 时原先叶子状态的 `sourceFilePath` 节点未被纳入 `expandedIds`。
   - 修复：新增 `notifyViewsOfSettingsChange` / `applySettingsUpdate` 与 `expandExternalSubtrees`，调整 MOC 深度/篇数/节点数或默认开关后实时重建并展开新增外链子层级。
2. **极简待办写回（`src/utils/todoToggle.ts`、`src/views/MarkdownMindMapView.ts`）**
   - 新增纯函数 `toggleMarkdownTodoLine`，保留 `\r\n` / `\n` 换行风格，写前校验行号边界、任务语法、选中状态与标题一致性（复用 `extractInlineMeta` 与 `stripInlineMarkdown`）。
   - `MarkdownMindMapView.toggleTodoForNode` 通过 `app.vault.process` 原子写回当前笔记并刷新导图，对 MOC 外部子笔记与只读格式保持禁用。
3. **节点内待办渲染与 Markdown 正文视觉对齐（`src/views/todoCheckbox.ts`、`src/views/CanvasRenderer.ts`、`src/views/OutlineRenderer.ts`、`styles.css`）**
   - 用 Obsidian 原生 `<input type="checkbox" class="task-list-item-checkbox mms-todo-checkbox">` 替代字符 `☐`/`☑`，已完成任务同步应用删除线与弱化文本样式（`.mms-todo-text.is-checked`），并防止复选框点击冒泡触发画布拖拽或跳转。
4. **设置页（Option）结构化排版（`src/settings.ts`、`styles.css`）**
   - 按「Markdown 解析与默认视图」「节点排版与卡片样式」「MOC 多笔记聚合」「外部文件格式扩展」四个 `.setHeading()` 分组整理，并为所有滑块补充实时数值胶囊（`.mms-setting-slider-val`）。

### 验证与同步结果
- `npm test`：12/12 用例全部通过（新增 `mocMaxSubDepth: 3` 断言与 `toggleMarkdownTodoLine` 完整校验测试）。
- `npm run build` 与 `npm run sync` 通过，已同步至 `test-vault/.obsidian/plugins/mindmap-lens/`。

---

## 2026-12-02 · 修复：MOC 子笔记深度 3/4 层在混合笔记下无法抽出的问题

### 根因定位
- 实际笔记（如 `汽车构成导图.md`、`关键尺寸背诵.md`）多采用 `mixed` 混合语法：`#`/`##` 标题下挂载 `- ### 小节` 与多层 `- 列表项`；而 `aggregateMocSheet` 内部此前写死 `mode: "headings-only"`，导致 2 级 `#` 标题以下的所有列表节点全部被跳过，设置 `mocMaxSubDepth` 为 3 或 4 仍只能看到前 2 层。
- 此外，原深度优先（DFS）裁剪可能在首条分支过深时耗尽 `maxSubNodesPerNote`（40 个）预算，挤占后续同级分支。

### 本次修复
1. `src/utils/mocAggregator.ts`、`src/views/MarkdownMindMapView.ts`、`src/settings.ts`：
   - 新增 `MocAggregateOptions.splitMode`（默认 `"mixed"`，仅当当前视图显式切换为 `"headings-only"` 时保持纯标题抽取）。
   - 子笔记节点截断改为按层广度优先（BFS），优先保留各浅层同级分支，再向第 3、4 层分配预算。
2. `tests/run-tests.mjs`：覆盖 `- ### ...` 与列表混排子笔记在 `maxSubDepth = 2 / 3 / 4` 及 `headings-only` 下的抽取断言。

---

## 2026-12-02 · v0.3.0 发版

### 本次完成内容
1. **版本号升级与文档同步（`manifest.json`、`package.json`、`package-lock.json`、`versions.json`、`README.md`）**
   - 版本号由 `0.2.0` 升级至 `0.3.0`，更新 `versions.json` 兼容映射及 `README.md` 核心特性说明（补充阅读态记忆、详情浮窗富文本、XMind 一键转存 Markdown、MOC 多笔记聚合与待办单点写回）。
2. **完整测试、生产构建与 GitHub Release 发布**
   - 验证 `npm test`（12/12）、`npm run build` 与 `npm run sync` 全部通过后，创建 `0.3.0` 标签并发布 `MindMap Lens v0.3.0` Release（附带 `main.js`、`manifest.json`、`styles.css`）。

---

## 2026-12-03 · 修复：初次打开导图时连线穿出根节点上下边框的问题

### 根因定位
- 当导图视图在隐藏态/未布局容器（如折叠的右侧边栏、后台打开的标签页或启动恢复的非激活页签）下执行首次 `render()` 时，`getBoundingClientRect()` 返回 `0×0`，导致所有节点被回退为 `64×32` 兜底尺寸；默认 `hGap = 64` 下连线起止横坐标 `x + 64` 与 `x + 128` 均落在 `depth-0`（`min-width: 140px`）根节点框内部，容器显现后连线即被实心根节点遮挡并从顶部/底部边框穿出。

### 本次修复
1. **隐藏态延迟测量与可见重排（[CanvasRenderer.ts](file:///f:/CustomTools/mindmap-lens/src/views/CanvasRenderer.ts)）**：
   - 在 `renderInternal` 中检测容器连通性、视口尺寸及节点测量尺寸，若仍处于 `0×0` 隐藏态则挂起 `ResizeObserver`（并在已具备视口尺寸但单帧未排版时提供最多 2 帧 `requestAnimationFrame` 补偿），待首次具备有效宽高后再清空重排与绘制连线；在 `destroy()` 与下次 `render()` 时统一清理观察器与帧回调。
2. **激活绑定去重（[MarkdownMindMapView.ts](file:///f:/CustomTools/mindmap-lens/src/views/MarkdownMindMapView.ts)、[main.ts](file:///f:/CustomTools/mindmap-lens/src/main.ts)）**：
   - 新增 `isBoundTo`，避免新建右侧边栏视图并在 `setViewState` 触发 `onOpen()` 已绑定同一笔记后再次重复解析。

### 验证与同步
- `npm test`（12/12）、`npm run build`（含 `tsc -noEmit -skipLibCheck`）与 `npm run sync` 通过，产物已同步至 `test-vault/.obsidian/plugins/mindmap-lens/`。

---

## 2026-12-03 · v0.3.1 发版

### 本次完成内容
1. **版本号升级与映射更新（`manifest.json`、`package.json`、`package-lock.json`、`versions.json`）**
   - 版本号由 `0.3.0` 升级至 `0.3.1`，补充 `versions.json` 兼容映射。
2. **完整测试、生产构建与 GitHub Release 发布**
   - 验证 `npm test`（12/12）、`npm run build` 与 `npm run sync` 全部通过后，创建 `0.3.1` 标签并发布 `MindMap Lens v0.3.1` Release（附带 `main.js`、`manifest.json`、`styles.css`）。

---

## 2026-12-14 · 修复阅读视图节点跳转与优化 MOC `[[文件名#标题]]` 局部聚合

### 根因定位
1. **阅读视图不跳转**：Obsidian 的 `MarkdownView` 在阅读视图（`getMode() === "preview"`）下仍保有隐藏的 `view.editor` 实例，`jumpToSourceLine` 误将定位与高亮发送给隐藏的 CodeMirror 编辑器，前台 `previewMode` 未收到滚动指令。
2. **MOC `#标题` 链接聚合从大标题开始**：`extractWikilinkTargets` 此前直接截断 `#` 子路径，且 `visitedPaths` 仅按文件路径去重、`buildSubNoteSkeletonNodes` 始终从整篇 `subRoot` 起算。

### 本次变更
1. **阅读视图定位与段落高亮（`src/views/MarkdownMindMapView.ts`、`src/views/editorHighlight.ts`、`styles.css`）**
   - `jumpToSourceLine` 按 `view.getMode()` 分流：`preview` 模式调用新增的 `highlightPreviewLine`，通过 `openFile(..., { eState: { line } })`、`view.setEphemeralState({ line })` 与 `view.previewMode.applyScroll(line)` 驱动阅读视图滚动定位，并优雅降级定位对应 section / `[data-line]` DOM 施加 2.4 秒闪烁高亮（`.mms-preview-line-highlight`）。
2. **MOC `[[文件名#标题]]` 局部子树聚合（`src/utils/mocAggregator.ts`、`tests/run-tests.mjs`）**
   - 保留完整双链目标与 `#标题` / `#父标题#子标题` 路径（区分 `#^block-id` 块引用与 `[[#本页标题]]` 内部锚点），仅匹配真实 Markdown 标题行，避免误命中同名列表项。
   - 去重键细化为 `path#headingPath`，支持同一笔记不同章节分别聚合且复用单次文件读取与解析缓存；`aggregatedNoteCount` 按去重文件篇数统计。
   - 智能去重挂载：单链接且节点标题等价于该 `#标题` 时直接展开其下级子节点，多链接或自定义上下文父节点则保留 `#标题` 自身作为第一级入口；失效 `#标题` 跳过不误挂整篇。

### 验证与同步
- `npm test`：13/13 用例全部通过（新增 `[[note#heading]]`、多级 `#父#子` 消歧、自定义上下文父节点、多链接同节点、失效标题与本页锚点覆盖测试）。
- `npm run build`（含 `tsc -noEmit -skipLibCheck`）与 `npm run sync` 通过，产物已同步至 `test-vault/.obsidian/plugins/mindmap-lens/`（`main.js` 107,792 bytes、`styles.css` 18,415 bytes）。


---

## 2026-12-15 · 新增独立虚拟导图视图与跨插件公开接口（Vault-Lens 联动支持）

### 本次变更
1. **独立虚拟视图与类型定义（`src/types.ts`、`src/views/MarkdownMindMapView.ts`）**
   - 新增 `VirtualMindMapPayload` 接口与独立视图类型 `VIEW_TYPE_VIRTUAL_MINDMAP = "mindmap-lens-virtual"`（`VirtualMindMapView extends MarkdownMindMapView`）。
   - 虚拟视图不绑定磁盘 `.md` 文件、不监听 `file-open` / `editor-change`，与右侧 Markdown 实时预览页签彻底隔离，同时完整复用画布/大纲渲染、缩放、搜索、局部聚焦、双链跳转与 SVG/PNG 导出能力。
   - 节点无待办写回权限（只读安全），支持传入预构建 `MindSheet` 或 `markdown` 文本，并支持覆盖默认展开层级 `defaultExpandDepth`。
2. **跨插件公开入口与叶节点双击跳转（`src/main.ts`、`src/views/CanvasRenderer.ts`、`src/views/EmbeddedMindMap.ts`）**
   - 在 `MindMapStudioPlugin` 暴露 `openVirtualMindMap(payload)`（按 `sourceId` 复用独立页签，`newTab: true` 新开页签）与 `mountEmbeddedMindMap(containerEl, options, callbacks)`（轻量嵌入式画布控制器，供 Vault-Lens 主视图平级「导图」模式直接挂载，支持热更新、自定义右键菜单与详情卡主按钮，设置变更广播自动同步）。
   - `CanvasRenderer` 优化叶节点双击交互：无子节点且携带 `node.href` 时双击直接打开对应链接/标题，并新增可选 `onNodeContextMenu` 与 `getInspectorAction` 扩展点。

### 验证与同步
- `npm test`：13/13 全部通过。
- `npm run build`（含 `tsc -noEmit -skipLibCheck`）与 `npm run sync` 全部通过。

---

## 2026-12-15 · 浮窗毛玻璃工具栏重构与分支伸缩/智能入镜动效升级

### 本次变更
1. **浮窗毛玻璃顶栏与共享组件（`src/views/toolbarHelpers.ts`、`src/views/MarkdownMindMapView.ts`、`src/views/MindMapView.ts`、`styles.css`）**
   - 抽取共享顶栏构造器，统一接入 Obsidian 内置 Lucide 图标（`setIcon`），消除双视图重复代码。
   - **三岛悬浮毛玻璃顶栏**：将左岛（标题徽标 + 带滑动指示器的胶囊分段切换）、中岛（一体化搜索胶囊，支持动态计数、空词自动收起与 `Esc` 清空）、右岛（动作胶囊）以及筛选面板、聚焦提示条统一放入 `.mms-floating-chrome` 悬浮层（空白处可穿透拖拽画布）；底部缩放条与详情浮窗同步升级为一致的毛玻璃浮窗质感；大纲/缩略图视图补充顶部安全留白。
   - **菜单收拢与主题污染隔离**：将原生 `<select>` `层级...` 改为 **`层级 ▾`** 菜单，将 `SVG` / `PNG`（及 XMind 视图的 `转存MD` / `复制为 Markdown`）合并进 **`导出 ▾`** 菜单；`筛选/样式` 增加生效筛选状态圆点；通过 `button.mms-btn` 提升权重并显式锁定透明底与零阴影，彻底隔离 Obsidian 全局 `button:not(.clickable-icon)` 灰底污染。
2. **节点折叠/展开锚定、按需智能入镜与方向伸缩（`src/views/CanvasRenderer.ts`、`styles.css`）**
   - 落地全链路克制动效：分段滑块位移、按钮微按压与搜索胶囊显隐、CSS Grid `0fr → 1fr` 筛选面板平滑展开、程序视口平滑过渡（拖拽与滚轮立即取消保 0 延迟跟手）、详情浮窗/聚焦条/视图切换淡入与定位脉冲光环；兼容 `@media (prefers-reduced-motion: reduce)`。
   - **节点折叠/展开物理动效**：彻底移除全量节点闪烁动画；点击折叠/展开时先锁定被点击节点于鼠标原位，兄弟分支通过 FLIP 无闪烁平滑让位/回拢，新展开子节点与连线从父节点对应侧边缘伸缩长出，折叠子节点通过轻量幽灵层沿对应方向缩回父节点后销毁；在不改变当前缩放比例前提下，按需智能平移保证子节点完整入镜（超长分支将首个子节点对齐上可视边界），并动态避让顶部浮窗高度（`getTopSafeMargin`）。
3. **本地插件同步路径配置（`scripts/sync-to-vault.mjs`、`.env.local`、`.gitignore`）**
   - `sync-to-vault.mjs` 支持读取仓库根目录 `.env.local` 中的 `OBSIDIAN_PLUGIN_DIR`（优先级：环境变量 > `.env.local` > `test-vault` 默认值），本地配置指向 `E:\总布置笔记\.obsidian\plugins\mindmap-lens`（`.env.local` 已加入 `.gitignore`，不会提交至仓库）。

### 验证与同步
- `npm run build`（含 `tsc -noEmit -skipLibCheck`）、`npm run sync`（同步至 `E:\总布置笔记\.obsidian\plugins\mindmap-lens`）与 `npm test`（13/13）均已实测通过。
