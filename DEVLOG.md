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
