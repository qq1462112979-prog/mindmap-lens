# MindMap Studio — Obsidian 整合型本地思维导图插件立项文档

> 本文档为新项目 **MindMap Studio**（插件 ID：`mindmap-studio`）的启动说明与技术架构蓝图，可直接作为新对话窗口的上下文输入。

---

## 1. 项目定位与目标

将 **外部导图文件离线阅读（如 `.xmind`）** 与 **库内 Markdown 笔记实时导图预览** 整合为一个轻量、纯本地、高度可定制的 Obsidian 插件，替代功能分散或臃肿的 `xmind-viewer`、`obsidian-mind-map` 与 `obsidian-markmind`。

### 核心原则
- **100% 纯本地离线**：不依赖外部 `iframe` 或云端接口，数据不离开本地。
- **聚焦“阅读、预览、筛选、导航”**：不做类似 MarkMind Rich 模式的重型自由画板编辑器，保持代码轻量与长期可维护性。
- **万级节点高性能**：沿用“按需懒加载可见树 + 内存级秒搜”机制，确保 10,000+ 节点大型导图秒开不卡顿。

---

## 2. 工程环境与路径约定

- **源码工作目录**：`F:\CustomTools\obsidianplugin`（建议在此目录下建立 `mindmap-studio/` 子目录，或直接作为仓库根目录）
- **目标测试笔记库**：`e:\总布置笔记`
- **构建输出目标**：`e:\总布置笔记\.obsidian\plugins\mindmap-studio\`（`main.js`、`manifest.json`、`styles.css`）
- **技术栈建议**：TypeScript + `esbuild`（Obsidian 官方标准插件脚手架）

### 可直接复用的参考实现与真实测试用例
1. **本地 XMind 解析与懒加载渲染参考**：
   - `e:\总布置笔记\.obsidian\plugins\xmind-viewer\main.js`
   - `e:\总布置笔记\.obsidian\plugins\xmind-viewer\styles.css`
   - 已验证可 28ms 解析 10,448 节点的真实文件：`e:\总布置笔记\40 参考资料\01 课件\总布置入门到精通教案-20260429.xmind`
2. **Markdown 笔记导图测试用例**：
   - `e:\总布置笔记\10 汽车原理\汽车构成导图.md`（包含 `#` 标题、`##` 二级标题、多级缩进列表，以及混合写法如 `- ### 发动机系统`）
   - `e:\总布置笔记\20 总布置实务\07 面试方法\关键尺寸背诵.md`（包含 YAML Frontmatter、多级标题与列表数值）

---

## 3. 核心功能需求

### 模块 A：多格式输入解析（Parsers）
所有输入源统一转换为标准内部树结构 `MindNode`：
```ts
export interface MindNode {
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  notes?: string;       // 备注/正文段落
  labels?: string[];    // 标签（如 #tag 或 XMind labels）
  href?: string;        // 外部链接或 Obsidian 内部双链
  sourceLine?: number;  // Markdown 源码行号（用于点击跳回原笔记）
  checked?: boolean;    // 待办状态（- [ ] / - [x]）
  children: MindNode[];
}
```
1. **XMind 解析器**：支持 XMind Zen/2020+（`content.json`）、XMind 8（`content.xml`）及内置缩略图 `Thumbnails/thumbnail.png`。
2. **Markdown 解析器**：解析当前活动 `.md` 笔记，支持自定义分层规则（见模块 B）。
3. **预留扩展接口**：后续可平滑扩展 `.opml`、`.mm`（FreeMind）等格式。

### 模块 B：自定义分层、筛选与样式管线（Transform Pipeline）
在 `MindNode` 进入渲染器前，提供右侧/顶部可折叠控制面板，实时调整预览效果：
1. **自定义分层逻辑（针对 Markdown）**：
   - 分层模式选择：`标题 + 列表混合` / `仅按标题分层` / `仅按列表缩进分层`。
   - 混合语法兼容：妥善处理类似 `- ### 标题` 的写法。
   - 局部根节点聚焦：支持选择任意分支/二级标题作为当前预览的临时根节点。
   - 默认展开深度：可设置初始展开 1~4 层或全部展开。
2. **内容筛选（Filter）**：
   - 按关键词 / `#标签` 过滤（保留命中节点及其祖先路径）。
   - 按节点属性过滤（如仅看包含待办 `- [ ]` 的节点、隐藏正文备注/代码块）。
   - 按最大显示深度截断（如只看前 3 层结构）。
3. **基本样式定制**：
   - 布局方向：右侧树形布局 / 左右平衡导图布局。
   - 连线风格：贝塞尔曲线 / 直角折线。
   - 节点样式：字号调节、层级配色（跟随 Obsidian 主题或内置多套配色）、紧凑/宽松间距。

### 模块 C：交互与联动体验
1. **双向联动（Markdown 预览模式）**：
   - 编辑左侧 `.md` 笔记时，右侧导图防抖自动刷新。
   - 点击导图节点可跳转并高亮 Markdown 编辑器中的对应行（`sourceLine`）。
2. **通用阅读能力**：
   - 鼠标拖拽平移、滚轮缩放、适应屏幕、`Ctrl+F` 跨折叠层级秒搜与定位。
   - 一键切换 **导图视图 / 大纲视图 /（XMind 缩略图视图）**。
   - 支持保存每个笔记或全局的默认偏好配置（`data.json`）。

---

## 4. 建议的目录结构

```text
mindmap-studio/
├── package.json
├── tsconfig.json
├── esbuild.config.mjs
├── manifest.json
├── styles.css
└── src/
    ├── main.ts                 # 插件入口：注册 FileView (.xmind) 与 Markdown 联动视图
    ├── types.ts                # MindNode 与插件配置类型定义
    ├── parsers/
    │   ├── zip.ts              # 轻量纯 JS ZIP 解析器
    │   ├── xmind.ts            # XMind content.json / content.xml 解析
    │   └── markdown.ts         # Markdown 分层解析（含 sourceLine 映射）
    ├── pipeline/
    │   └── transform.ts        # 分层裁剪、标签/关键词筛选、聚焦子树
    ├── views/
    │   ├── MindMapView.ts      # 主视图容器与工具栏、搜索、筛选面板
    │   ├── CanvasRenderer.ts   # 懒加载树形/导图画布 + SVG 连线 + 缩放拖拽
    │   └── OutlineRenderer.ts  # 树形大纲视图
    └── settings.ts             # 插件设置页（默认样式、分层规则、同步输出配置）
```

---

## 5. 新窗口启动提示词（可直接复制给新对话）

> 请阅读 `F:\CustomTools\obsidianplugin\MindMap-Studio-立项文档.md`，帮我在 `F:\CustomTools\obsidianplugin\mindmap-studio` 初始化标准的 Obsidian TypeScript + esbuild 插件项目，并分阶段实现文档中的架构。先从阶段一（脚手架搭建 + 迁移 `xmind-viewer` 的本地 XMind 解析与懒加载渲染）开始，构建产物同步输出到 `e:\总布置笔记\.obsidian\plugins\mindmap-studio\`。

