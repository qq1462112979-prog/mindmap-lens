export interface MindLink {
  label: string;
  href: string;
}

export interface MindNode {
  id: string;
  parentId: string | null;
  depth: number;
  title: string;
  notes?: string;
  labels?: string[];
  href?: string;
  links?: MindLink[];
  sourceLine?: number;
  sourceFilePath?: string;
  checked?: boolean;
  children: MindNode[];
}

export interface MindSheet {
  id: string;
  title: string;
  rootTopic: MindNode | null;
  topicCount: number;
}

export interface VirtualMindMapPayload {
  /** 同源页签复用标识（不传或 newTab=true 时新建独立页签） */
  sourceId?: string;
  /** 强制在新页签打开，不复用已有 sourceId 页签 */
  newTab?: boolean;
  /** 导图根标题与页签标题 */
  title: string;
  /** 顶栏来源前缀角标（如 "Vault-Lens"） */
  sourceLabel?: string;
  /** 相对双链解析基准路径（如目录路径或 ""） */
  sourcePath?: string;
  /** Markdown 文本源（与 sheet 二选一） */
  markdown?: string;
  /** 预构建 MindSheet（优先于 markdown，可无损携带标签与双链） */
  sheet?: MindSheet;
  /** 解析 markdown 时的拆分模式，默认 "mixed" */
  splitMode?: MarkdownSplitMode;
  /** 是否在筛选/样式栏显示 Markdown 拆分与 MOC 选项，默认 false */
  showMarkdownOptions?: boolean;
  /** 初始默认展开层级（可选，未传则遵循全局设置） */
  defaultExpandDepth?: number;
}

export interface EmbeddedMindMapUpdateOptions {
  /** 导图根标题（用于导出默认文件名与解析标题） */
  title: string;
  /** 相对双链解析基准路径（如当前目录路径或 ""） */
  sourcePath?: string;
  /** 预构建 MindSheet（优先于 markdown） */
  sheet?: MindSheet;
  /** Markdown 文本源（与 sheet 二选一） */
  markdown?: string;
  /** 解析 markdown 时的拆分模式 */
  splitMode?: MarkdownSplitMode;
  /** 默认展开层级（覆盖全局设置） */
  defaultExpandDepth?: number;
  /** 为 true 时重置视口与展开态（切换目标目录时建议为 true） */
  resetView?: boolean;
}

export interface EmbeddedMindMapCallbacks {
  /** 节点右键菜单回调（宿主可接管为自定义目录/文件菜单） */
  onNodeContextMenu?: (node: MindNode, evt: MouseEvent) => void;
  /** 节点详情卡附加主按钮（例如目录节点的“钻入此目录”） */
  getInspectorAction?: (
    node: MindNode
  ) => { label: string; onClick: () => void } | null;
  /** 局部聚焦分支变更通知（用于宿主展示“恢复整篇”提示条） */
  onFocusBranchChange?: (focusedNode: MindNode | null) => void;
}

export interface EmbeddedMindMapHandle {
  update(options: EmbeddedMindMapUpdateOptions): void;
  expandToLevel(level: number): void;
  collapseToRoot(): void;
  fitToScreen(): void;
  setLayoutDirection(dir: LayoutDirection): void;
  getLayoutDirection(): LayoutDirection;
  clearFocusSubtree(): void;
  exportSvg(filename?: string): void;
  exportPng(filename?: string): Promise<void>;
  applySettingsUpdate(): void;
  destroy(): void;
}

export interface ParsedXMindResult {
  sheets: MindSheet[];
  thumbnailBytes: Uint8Array | null;
  thumbnailMimeType: string;
}

export type ViewMode = "mindmap" | "outline" | "thumbnail";
export type MarkdownSplitMode = "mixed" | "headings-only" | "lists-only";
export type LayoutDirection = "right" | "balanced";
export type LineStyle = "bezier" | "orthogonal";
export type NodeSpacing = "compact" | "normal" | "relaxed" | "custom";
export type ColorTheme = "obsidian" | "ocean" | "forest" | "sunset";

export interface TransformOptions {
  searchQuery?: string;
  onlyUncheckedTodo?: boolean;
  hideNotes?: boolean;
  maxDepth?: number | null;
  focusNodeId?: string | null;
}

export interface NoteViewPreferences {
  splitMode?: MarkdownSplitMode;
  layoutDirection?: LayoutDirection;
  lineStyle?: LineStyle;
  nodeSpacing?: NodeSpacing;
  colorTheme?: ColorTheme;
  maxDepth?: number | null;
  hideNotes?: boolean;
  onlyUncheckedTodo?: boolean;
  mocAggregate?: boolean;
}

export interface ViewportState {
  scale: number;
  panX: number;
  panY: number;
}

export interface SheetReadingState {
  expandedKeys: string[];
  keyMode: "id" | "path";
  selectedKey?: string | null;
  viewport?: ViewportState;
}

export interface FileReadingState {
  sheetIdx?: number;
  sheets: Record<string, SheetReadingState>;
  updatedAt: number;
}

export interface MindMapStudioSettings {
  markdownSplitMode: MarkdownSplitMode;
  defaultExpandDepth: number;
  layoutDirection: LayoutDirection;
  lineStyle: LineStyle;
  fontSize: number;
  nodeMaxWidth: number;
  nodeSpacing: NodeSpacing;
  customHGap: number;
  customVGap: number;
  colorTheme: ColorTheme;
  showNoteBadge: boolean;
  enableOpmlExtensions: boolean;
  defaultMocAggregate: boolean;
  mocMaxLinkedNotes: number;
  mocMaxSubDepth: number;
  mocMaxSubNodesPerNote: number;
  notePreferences: Record<string, NoteViewPreferences>;
  readingStates: Record<string, FileReadingState>;
}

export const DEFAULT_SETTINGS: MindMapStudioSettings = {
  markdownSplitMode: "mixed",
  defaultExpandDepth: 3,
  layoutDirection: "right",
  lineStyle: "bezier",
  fontSize: 14,
  nodeMaxWidth: 320,
  nodeSpacing: "normal",
  customHGap: 64,
  customVGap: 18,
  colorTheme: "obsidian",
  showNoteBadge: false,
  enableOpmlExtensions: true,
  defaultMocAggregate: false,
  mocMaxLinkedNotes: 20,
  mocMaxSubDepth: 2,
  mocMaxSubNodesPerNote: 40,
  notePreferences: {},
  readingStates: {},
};
