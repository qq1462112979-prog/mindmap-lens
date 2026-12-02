# MindMap Lens

100% 纯本地离线的 Obsidian 思维导图插件，整合外部导图阅读（`.xmind` / `.opml` / `.mm`）与库内 Markdown 笔记实时导图预览。

## 核心特性

- **多格式纯本地解析**：
  - `.xmind`：支持 XMind Zen / 2020+（`content.json`）、XMind 8（`content.xml`）及内置缩略图，万级节点秒开。
  - `.opml` / `.mm`：支持 OPML 与 FreeMind XML 只读导图浏览（可在插件设置中开关）。
  - `.md`：实时联动预览当前活动 Markdown 笔记，支持 `标题 + 列表混合` / `仅按标题` / `仅按列表缩进` 三种分层模式，兼容 `- ### 标题` 等混合写法。
  - **MOC 多笔记聚合（可选）**：支持一键将当前笔记内一层 `[[双链]]` 子笔记（含标题与列表层级）拼接为跨笔记导图骨架，并用虚线卡片与来源角标清晰区分外链节点，点击直接跨笔记定位对应行。
- **高性能按需懒加载渲染**：
  - 仅构造、测量并绘制已展开路径的可见节点，真实 DOM 尺寸排版零重叠。
  - 支持节点与大纲行内 Markdown 富文本渲染（`**加粗**`、`*斜体*`、`***粗斜体***`、`~~删除线~~`、`` `行内代码` ``、`==高亮==`），节点内待办复选框与 Obsidian 正文样式一致并支持**点击原地切换写回**（`[ ]` ↔ `[x]`）。
  - 支持 **导图 / 大纲 / 缩略图** 切换，支持 **右侧树形 / 左右平衡** 布局、**贝塞尔曲线 / 直角折线** 连线，以及**单文件阅读态记忆**（自动记住展开/折叠状态与视口缩放位置）。
- **双向定位、详情浮窗与链接直达**：
  - 点击节点在右下角详情浮窗使用 Obsidian 原生渲染完整展示备注中的**代码块、表格、引用/Callout** 并支持点击备注内双链与外链。
  - 点击 Markdown 导图或大纲节点，跳回编辑器对应行并整行闪烁高亮。
  - 编辑器内可通过右键菜单「在导图中定位此行」或命令面板反向定位导图节点。
  - 导图与大纲内的 `↗ 链接` 支持 `[[双链]]`、库内附件（`.xlsx`/`.pdf`）、`xmind:#` 画布内链及网页链接直达。
- **筛选、样式、转存与导出**：
  - 支持关键词/`#标签` 筛选（保留祖先路径）、仅未完成待办过滤、最大深度截断与分支聚焦。
  - 支持单笔记偏好记忆（`data.json`）、4 套配色方案、节点最大宽度及横向/纵向像素级间距调节。
  - 支持 `.xmind` / `.opml` / `.mm` **一键转存为库内 Markdown 笔记**或复制为 Markdown。
  - 支持纯本地导出当前可见导图为 **SVG** 矢量图或 2x 高清 **PNG** 图片。

## 常用快捷键

- `Ctrl/Cmd + F`：聚焦视图内搜索框（`Enter` / `Shift+Enter` 上下跳转匹配）。
- `Ctrl/Cmd + 0`：适应屏幕并居中导图。
- `↑` / `↓` / `←` / `→`：点击画布后用方向键在节点间导航；`Space` / `Enter` 展开或折叠当前节点。
- 滚轮：缩放画布（`Shift + 滚轮` 横向平移）；鼠标左键拖拽平移。

## 安装与更新

### 方式一：通过 BRAT 安装（推荐，后续可一键检查更新）

1. 在 Obsidian 社区插件市场安装并启用 **BRAT**。
2. 打开 BRAT 设置，点击 **Add Beta plugin**。
3. 输入仓库地址：`https://github.com/qq1462112979-prog/mindmap-lens`。
4. 添加后在 **第三方插件** 列表中启用 **MindMap Lens**，后续新建库或发版后均可直接在 BRAT 中点击检查更新。

### 方式二：手动安装 Release 产物

1. 前往 [Releases](https://github.com/qq1462112979-prog/mindmap-lens/releases) 下载最新版本的 `main.js`、`manifest.json`、`styles.css`。
2. 放入目标笔记库的 `.obsidian/plugins/mindmap-lens/` 目录，在 Obsidian 设置中启用 **MindMap Lens** 即可。

## 开发与测试

```bash
npm install
npm test        # 运行解析器与管线自动化测试
npm run build   # TypeScript 类型检查 + esbuild 生产构建并同步到 test-vault 测试库
npm run sync    # 仅同步 main.js、manifest.json、styles.css 到 test-vault 测试库
```

- 默认同步目标为仓库根目录下的 `test-vault/.obsidian/plugins/mindmap-lens/`（已在 `.gitignore` 中忽略，可在 Obsidian 中直接打开 `test-vault` 作为独立测试库）；如需同步到其他笔记库，可设置环境变量 `OBSIDIAN_PLUGIN_DIR`。
