# MindMap Lens — 项目工程规范与 Agent 协作指南

> 本文件为 **MindMap Lens**（`mindmap-lens`，原 `mindmap-studio`）的项目级开发规范与 AI Agent 协作准则。所有在本仓库工作的开发者与 Agent 均须遵守。

---

## 1. 项目定位与技术边界

- **核心定位**：100% 纯本地离线的 Obsidian 思维导图插件，整合外部 `.xmind` 阅读与库内 `.md` 笔记实时导图预览。
- **架构原则**：
  - 聚焦 **阅读、预览、筛选、导航**，不做类似 MarkMind Rich 模式的重型自由画板编辑器，保持代码轻量与可长期维护性。
  - **按需懒加载**：万级节点导图仅构建、测量并绘制已展开路径上的可见节点，禁止一次性全量创建隐藏节点 DOM。
  - **严格离线**：禁止引入外部 `iframe` 或云端网络请求。

---

## 2. 目录职责与数据契约

```text
src/
├── main.ts                     # 插件入口：注册视图、命令、Ribbon、编辑器扩展、右键菜单与设置页
├── types.ts                    # 全局类型契约（MindNode、MindSheet、TransformOptions、Settings）
├── settings.ts                 # 插件设置页（PluginSettingTab）
├── parsers/                    # 格式解析层：只负责把外部文件/文本转为标准 MindSheet，不碰 DOM
│   ├── zip.ts                  # 纯 JS ZIP 解析（Node zlib 优先，Web DecompressionStream 降级）
│   ├── xmind.ts                # XMind content.json / content.xml 解析
│   ├── opml.ts                 # OPML (.opml) 与 FreeMind (.mm) XML 解析
│   └── markdown.ts             # Markdown 分层解析（含 sourceLine 映射、多链接与混合写法兼容）
├── pipeline/                   # 数据处理层：纯函数，不修改原树
│   └── transform.ts            # 关键词/标签筛选、待办过滤、最大深度截断、局部聚焦
└── views/                      # 视图与渲染层：只消费 MindSheet / MindNode，严禁写解析逻辑
    ├── CanvasRenderer.ts       # 懒加载画布、SVG 连线、键盘导航、SVG/PNG 导出与详情浮窗
    ├── OutlineRenderer.ts      # 树形大纲视图
    ├── ControlsBar.ts          # 共享的筛选与样式控制面板
    ├── MindMapView.ts          # .xmind / .opml / .mm FileView 容器
    ├── MarkdownMindMapView.ts  # .md 实时联动预览与双向定位容器
    ├── editorHighlight.ts      # CodeMirror 6 跳转行闪烁高亮扩展
    └── linkOpener.ts           # 节点内链接统一打开（xmind:# / [[双链]] / http / 本地附件）
tests/
└── run-tests.mjs               # Node 原生零依赖解析与管线测试集（npm test）
```

---

## 3. UI 排版与样式铁律

1. **真实 DOM 测量原则**：
   - `CanvasRenderer` 必须先在未缩放舞台（足够宽度 `4000px`）批量创建可见节点 DOM，再单次读取 `getBoundingClientRect()` 并 `Math.ceil` 向上取整用于排版。
   - **严禁**将 `offsetWidth` 取整后的像素值写回 `el.style.width` 覆盖 CSS `width: max-content`，否则亚像素缺失会触发二次折行导致上下节点框遮挡。
2. **样式隔离**：
   - 所有自定义 CSS 类名必须使用 `mms-` 前缀。
   - 节点内交互按钮（如 `.mms-toggle-pill`、`.mms-meta-link-btn`）必须显式声明 `box-sizing: border-box`、`margin: 0` 与 `box-shadow: none !important`，防止被 Obsidian 全局主题的 `button` 样式污染。
3. **事件穿透防护**：
   - 节点内可点击子元素必须在 `click` 中 `e.stopPropagation()`，且纳入画布 `pointerdown` 的拖拽忽略选择器中。

---

## 4. 构建与测试库同步流程

- **测试库路径**：仓库内独立测试库 `test-vault/.obsidian/plugins/mindmap-lens/`（已加入 `.gitignore`，可通过环境变量 `OBSIDIAN_PLUGIN_DIR` 覆盖为其他 Vault 路径）。
- **验证前强制流程**：每次修改源码或样式后、向用户交付验证前，必须依次执行：
  1. `npm run build`（执行 `tsc -noEmit -skipLibCheck` 类型检查 + `esbuild` 生产打包）；
  2. `npm run sync`（调用 `scripts/sync-to-vault.mjs` 同步 `main.js`、`manifest.json`、`styles.css`）；
  3. 检查目标目录文件大小与时间戳，确认同步生效。

---

## 5. 开发日志与 Git 自动触发节点规范

### 5.1 开发日志（`DEVLOG.md`）
- 每完成一个阶段、核心特性或重要 Bug 修复，必须在 `DEVLOG.md` 追加一条简洁日志（记录变更点、根因与验证结果）。

### 5.2 Git 提交触发节点与安全红线
为保持仓库历史清晰、可回滚，Agent 在满足以下 **Git 触发节点** 且全部验证通过时，应执行（或在首次未授权时主动发起）一次规范的 Git 提交：
1. **阶段里程碑完成**：如阶段一/二/三开发全部完工并通过实测。
2. **独立功能闭环**：如新增解析器、完成某一完整交互增强（如“节点内链接优化”）。
3. **关键 Bug 根治并验证通过**：如修复核心排版、崩溃或数据解析缺陷。
4. **工程脚手架或规范落地**：如构建脚本、同步脚本或 `AGENTS.md` 建立完成。

**每次执行 Git 提交必须严格遵守以下安全红线**：
1. 提交前必须运行 `git status` 与 `git diff` 核对变更范围。
2. **只精确暂存本任务修改/新增的源码与文档路径**（`git add <file1> <file2> ...`），**严禁执行 `git add -A` 或 `git add .`**，防止误将本地草稿（如 `issue`）或临时文件提交进仓库。
3. 若工作区存在不属于本任务的未提交改动，必须先停下向用户确认，严禁私自并入或丢弃（`checkout` / `restore` / `reset`）。
4. 提交信息遵循 Conventional Commits 中文简述格式：
   - `feat: ...`（新功能）
   - `fix: ...`（缺陷修复）
   - `refactor: ...`（重构）
   - `docs: ...`（文档与规范）
   - `chore: ...`（构建/同步脚本）

